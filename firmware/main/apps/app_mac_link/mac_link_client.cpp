/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "mac_link_client.h"
#include "mac_link_protocol.h"
#include "microphone.h"
#include "speech_player.h"
#include "wake_word.h"
#include <hal/hal.h>
#include <hal/utils/local_network/avatar_socket.h>
#include <mooncake_log.h>
#include <board.h>
#include <assets/lang_config.h>
#include <ssid_manager.h>
#include <wifi_manager.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <algorithm>
#include <atomic>
#include <mutex>
#include <string_view>
#include <utility>
#include <vector>

namespace mac_link {

static const std::string _tag = "MacLink";

static constexpr uint32_t PingIntervalMs     = 5000;
static constexpr uint32_t SilenceTimeoutMs   = 15000;
static constexpr uint32_t RetryMinMs         = 2000;
static constexpr uint32_t RetryMaxMs         = 15000;
static constexpr size_t MaxPendingMessages   = 8;
// A replaced speech can still be waiting when the next one arrives.
static constexpr size_t MaxPendingAudioBytes = 2 * SpeechWindowBytes;
static constexpr uint32_t AudioReportBytes   = SpeechWindowBytes / 10;
static constexpr uint32_t AudioTimeoutMs     = 5000;
static constexpr size_t MicFrameBytes        = 1920;
// The Mac answers every recording, unless something went wrong there.
static constexpr uint32_t ThinkingTimeoutMs  = 90000;
static constexpr uint32_t WakeWordRetryMs    = 1000;

struct Incoming {
    std::string data;
    bool is_audio;
};

struct MacLinkClient::State {
    mutable std::mutex mutex;
    Snapshot snapshot;
    // Sound and messages share it, because their order matters.
    std::vector<Incoming> inbox;
    size_t inbox_audio_bytes = 0;
    SpeechPlayer player;
    // Only the client task uses these.
    WakeWord wake_word;
    Microphone microphone{wake_word};
    uint32_t mic_id           = 0;
    bool mic_waiting          = false;  // For the wake word. Never together with mic_active.
    uint32_t mic_waiting_since = 0;
    bool mic_active           = false;
    bool mic_announced        = false;
    uint32_t thinking_since   = 0;

    std::atomic<bool> stopping{false};
    std::atomic<bool> running{false};
    std::atomic<uint32_t> taps{0};
    std::atomic<uint32_t> last_receive{0};

    void set(LinkState state)
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (snapshot.state != state) {
            mclog::tagInfo(_tag, "state {} -> {}", static_cast<int>(snapshot.state), static_cast<int>(state));
            snapshot.state = state;
        }
    }

    void set(ListenState listen)
    {
        std::lock_guard<std::mutex> lock(mutex);
        snapshot.listen = listen;
    }

    void set_wakes(bool wakes)
    {
        std::lock_guard<std::mutex> lock(mutex);
        snapshot.wakes = wakes;
    }

    ListenState listen_state() const
    {
        std::lock_guard<std::mutex> lock(mutex);
        return snapshot.listen;
    }

    void receive(const char* data, size_t len, bool binary)
    {
        last_receive = GetHAL().millis();
        std::lock_guard<std::mutex> lock(mutex);
        if (binary) {
            if (len == 0 || inbox_audio_bytes + len > MaxPendingAudioBytes) {
                mclog::tagWarn(_tag, "drop audio, size: {}", len);
                return;
            }
            inbox_audio_bytes += len;
            inbox.push_back({std::string(data, len), true});
            return;
        }
        if (len > MaxMessageBytes) {
            mclog::tagWarn(_tag, "drop message, size: {}", len);
            return;
        }
        // Drops the oldest, so that a stop behind a flood still arrives.
        const auto is_message = [](const Incoming& item) { return !item.is_audio; };
        if (std::count_if(inbox.begin(), inbox.end(), is_message) >= static_cast<int>(MaxPendingMessages)) {
            mclog::tagWarn(_tag, "too many messages, drop the oldest");
            inbox.erase(std::find_if(inbox.begin(), inbox.end(), is_message));
        }
        inbox.push_back({std::string(data, len), false});
    }

    std::vector<Incoming> take_inbox()
    {
        std::lock_guard<std::mutex> lock(mutex);
        inbox_audio_bytes = 0;
        return std::exchange(inbox, {});
    }

    void wait(uint32_t ms) const
    {
        const uint32_t start = GetHAL().millis();
        while (!stopping && GetHAL().millis() - start < ms) {
            vTaskDelay(pdMS_TO_TICKS(50));
        }
    }

    void apply(const Message& message)
    {
        std::lock_guard<std::mutex> lock(mutex);
        switch (message.type) {
            case Message::Type::Text:
                snapshot.text = message.text;
                snapshot.text_revision++;
                if (snapshot.listen == ListenState::Thinking) {
                    snapshot.listen = ListenState::Ready;
                }
                break;
            case Message::Type::Face:
                snapshot.emotion = message.emotion;
                snapshot.emotion_revision++;
                break;
            case Message::Type::Head:
                snapshot.head = {false, message.yaw, message.pitch};
                snapshot.head_revision++;
                break;
            case Message::Type::Stop:
                snapshot.head = {};
                snapshot.head_revision++;
                player.buffer().stop(SpeechBuffer::State::Stopped);
                microphone.cancel();
                if (snapshot.listen == ListenState::Thinking) {
                    snapshot.listen = ListenState::Ready;
                }
                break;
            case Message::Type::AudioStart:
                player.buffer().begin(message.id, message.volume);
                break;
            case Message::Type::AudioEnd:
                player.buffer().end(message.id);
                break;
            case Message::Type::Listen:
            case Message::Type::Hello:
            case Message::Type::Pong:
                break;
        }
    }

    void start_listening(bool is_follow_up);
    void update_wake_word();
    void stop_microphone();
    void begin_recording();
    void send_recording(local_network::AvatarSocket& socket);
    bool start_wifi();
    void run();
    bool serve(local_network::AvatarSocket& socket);
};

// Starting through WifiBoard arms a timer that reboots into the App setup when
// Wi-Fi is unavailable. Here the user stays in this app and can leave it.
bool MacLinkClient::State::start_wifi()
{
    auto& wifi = WifiManager::GetInstance();
    if (wifi.IsConnected()) {
        return true;
    }
    if (SsidManager::GetInstance().GetSsidList().empty()) {
        set(LinkState::WifiNotSetUp);
        return false;
    }
    set(LinkState::WifiConnecting);
    WifiManagerConfig config;
    config.ssid_prefix = "Xiaozhi";
    config.language    = Lang::CODE;
    if (!wifi.IsInitialized() && !wifi.Initialize(config)) {
        set(LinkState::Failed);
        return false;
    }
    wifi.StartStation();
    return true;
}

void MacLinkClient::State::run()
{
    if (std::string_view(CONFIG_STACKCHAN_MAC_LINK_URL).empty() ||
        std::string_view(CONFIG_STACKCHAN_MAC_LINK_TOKEN).empty()) {
        set(LinkState::NotConfigured);
        return;
    }
    if (!start_wifi()) {
        return;
    }

    player.start();
    uint32_t retry_ms = RetryMinMs;
    while (!stopping) {
        if (!WifiManager::GetInstance().IsConnected()) {
            set(LinkState::WifiConnecting);
            wait(200);
            continue;
        }

        set(LinkState::MacConnecting);
        take_inbox();
        bool was_connected = false;
        {
            local_network::AvatarSocket socket(*Board::GetInstance().GetNetwork(), 1,
                                               local_network::AvatarSocket::RemoteSendTimeoutMs);
            socket.SetHeader("Authorization", "Bearer " CONFIG_STACKCHAN_MAC_LINK_TOKEN);
            // The socket joins its receive task before it is destroyed, so this
            // callback cannot outlive the state.
            socket.OnData([this](const char* data, size_t len, bool binary) { receive(data, len, binary); });
            if (socket.Connect(CONFIG_STACKCHAN_MAC_LINK_URL)) {
                was_connected = serve(socket);
                stop_microphone();
                set(ListenState::Off);
                player.buffer().stop(SpeechBuffer::State::Stopped);
            }
        }
        if (stopping) {
            break;
        }
        retry_ms = was_connected ? RetryMinMs : std::min(retry_ms * 2, RetryMaxMs);
        set(LinkState::Retrying);
        wait(retry_ms);
    }
    player.stop();
}

void MacLinkClient::State::start_listening(bool is_follow_up)
{
    // The wake word may have been faster.
    update_wake_word();
    if (mic_active || listen_state() != ListenState::Ready) {
        return;
    }
    // StackChan must not hear itself. The microphone waits for the speaker.
    player.buffer().stop(SpeechBuffer::State::Stopped);
    if (std::exchange(mic_waiting, false)) {
        microphone.begin(is_follow_up);
    } else {
        microphone.start(is_follow_up);
    }
    begin_recording();
}

void MacLinkClient::State::begin_recording()
{
    mic_active    = true;
    mic_announced = false;
    mic_id++;
}

void MacLinkClient::State::stop_microphone()
{
    microphone.stop();
    mic_active  = false;
    mic_waiting = false;
}

// Keeps the microphone waiting for the wake word whenever nothing else needs it
// or the speaker.
void MacLinkClient::State::update_wake_word()
{
    const uint32_t now = GetHAL().millis();
    if (mic_waiting) {
        switch (microphone.state()) {
            case Microphone::State::Opening:
            case Microphone::State::Waiting:
                return;
            case Microphone::State::Off:
            case Microphone::State::Cancelled:
            case Microphone::State::Failed:
                mic_waiting = false;
                return;
            case Microphone::State::Listening:
            case Microphone::State::Ended:
            case Microphone::State::NoVoice:
                mic_waiting = false;
                begin_recording();
                return;
        }
    }
    const bool is_speaking = player.buffer().status().state == SpeechBuffer::State::Playing;
    if (mic_active || is_speaking || now - mic_waiting_since < WakeWordRetryMs) {
        return;
    }
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (!snapshot.wakes || snapshot.listen != ListenState::Ready) {
            return;
        }
    }
    mic_waiting       = true;
    mic_waiting_since = now;
    microphone.wait_for_wake_word();
}

void MacLinkClient::State::send_recording(local_network::AvatarSocket& socket)
{
    if (!mic_active) {
        return;
    }
    const auto mic = microphone.state();
    if (mic == Microphone::State::Opening || mic == Microphone::State::Waiting) {
        return;
    }
    if (!mic_announced) {
        mic_announced = true;
        set(ListenState::Listening);
        socket.Send(make_mic_start(mic_id));
    }
    const auto sound = microphone.take();
    for (size_t sent = 0; sent < sound.size(); sent += MicFrameBytes) {
        socket.SendBinary(reinterpret_cast<const uint8_t*>(sound.data()) + sent,
                          std::min(MicFrameBytes, sound.size() - sent));
    }
    if (mic == Microphone::State::Listening) {
        return;
    }

    mic_active = false;
    if (mic == Microphone::State::Ended) {
        thinking_since = GetHAL().millis();
        set(ListenState::Thinking);
        socket.Send(make_mic_end(mic_id));
        return;
    }
    set(ListenState::Ready);
    socket.Send(make_mic_cancel(mic_id, mic == Microphone::State::NoVoice     ? "no-voice"
                                        : mic == Microphone::State::Cancelled ? "stopped"
                                                                              : "failed"));
}

// Returns whether the Mac accepted this device before the link ended.
bool MacLinkClient::State::serve(local_network::AvatarSocket& socket)
{
    bool ready         = false;
    uint32_t last_ping = GetHAL().millis();
    last_receive       = last_ping;
    // Taps made while the Mac was away are not replayed.
    uint32_t sent_taps = taps;
    uint32_t last_audio = last_ping;
    SpeechBuffer::Status reported = player.buffer().status();

    if (!socket.Send(make_hello())) {
        return false;
    }
    while (!stopping && socket.IsConnected()) {
        for (const auto& [raw, is_audio] : take_inbox()) {
            if (is_audio) {
                last_audio = GetHAL().millis();
                player.buffer().write(raw.data(), raw.size());
                continue;
            }
            const auto message = parse_message(raw);
            if (!message) {
                mclog::tagWarn(_tag, "ignore unknown message, size: {}", raw.size());
                continue;
            }
            if (message->type == Message::Type::Hello) {
                if (message->version != ProtocolVersion) {
                    mclog::tagError(_tag, "unsupported protocol version: {}", message->version);
                    return false;
                }
                ready     = true;
                sent_taps = taps;
                set(LinkState::Connected);
                set(message->listens ? ListenState::Ready : ListenState::Off);
                set_wakes(message->wakes && wake_word.load());
            } else if (message->type != Message::Type::Pong && ready) {
                // The speaker and the microphone cannot be on together.
                if (message->type == Message::Type::AudioStart && mic_waiting) {
                    stop_microphone();
                }
                apply(*message);
                if (message->type == Message::Type::Listen) {
                    start_listening(true);
                }
                mclog::tagInfo(_tag, "command received, id: {}", message->id);
                // The reports about a speech stand in for its ack.
                if (message->type == Message::Type::AudioStart) {
                    last_audio = GetHAL().millis();
                } else if (message->type != Message::Type::AudioEnd) {
                    socket.Send(make_ack(message->id));
                }
            }
        }

        const uint32_t tap_count = taps;
        if (ready && tap_count != sent_taps) {
            sent_taps = tap_count;
            if (listen_state() == ListenState::Off) {
                socket.Send(make_tap(tap_count));
            } else if (mic_active) {
                // Before that, the user does not know that it is listening.
                if (mic_announced) {
                    microphone.finish();
                }
            } else {
                start_listening(false);
            }
        }
        update_wake_word();
        send_recording(socket);

        const uint32_t now = GetHAL().millis();
        // The Mac sends more as soon as it learns what has been played.
        const auto speech = player.buffer().status();
        if (speech.id != reported.id || speech.state != reported.state ||
            speech.played_bytes - reported.played_bytes >= AudioReportBytes) {
            if (speech.played_bytes != reported.played_bytes) {
                last_audio = now;
            }
            reported = speech;
            socket.Send(make_audio(speech));
        }
        if (listen_state() == ListenState::Thinking && now - thinking_since >= ThinkingTimeoutMs) {
            set(ListenState::Ready);
        }
        if (now - last_audio >= AudioTimeoutMs) {
            player.buffer().stop(SpeechBuffer::State::Failed);
        }

        if (now - last_ping >= PingIntervalMs) {
            last_ping = now;
            socket.Send(make_ping());
        }
        // Signed, because the receive task may store a tick later than now.
        if (static_cast<int32_t>(now - last_receive) >= static_cast<int32_t>(SilenceTimeoutMs)) {
            mclog::tagWarn(_tag, "no data from the Mac, closing the link");
            break;
        }
        vTaskDelay(pdMS_TO_TICKS(30));
    }
    return ready;
}

MacLinkClient::MacLinkClient() : _state(std::make_shared<State>())
{
}

MacLinkClient::~MacLinkClient()
{
    _state->stopping = true;
}

void MacLinkClient::start()
{
    if (_state->running.exchange(true)) {
        return;
    }
    auto* argument = new std::shared_ptr<State>(_state);
    // Starting Wi-Fi reads NVS, so the stack has to be in internal RAM.
    const auto created = xTaskCreate(
        [](void* opaque) {
            {
                std::unique_ptr<std::shared_ptr<State>> state(static_cast<std::shared_ptr<State>*>(opaque));
                (*state)->run();
                (*state)->running = false;
            }
            vTaskDelete(nullptr);
        },
        "mac_link", 8192, argument, 2, nullptr);
    if (created != pdPASS) {
        delete argument;
        _state->running = false;
        _state->set(LinkState::Failed);
    }
}

void MacLinkClient::stop(uint32_t timeout_ms)
{
    _state->stopping     = true;
    const uint32_t start = GetHAL().millis();
    while (_state->running && GetHAL().millis() - start < timeout_ms) {
        GetHAL().delay(10);
    }
}

Snapshot MacLinkClient::snapshot() const
{
    std::lock_guard<std::mutex> lock(_state->mutex);
    auto snapshot     = _state->snapshot;
    snapshot.speaking = _state->player.buffer().status().state == SpeechBuffer::State::Playing;
    snapshot.mouth    = _state->player.mouth();
    return snapshot;
}

void MacLinkClient::tap()
{
    _state->taps++;
}

}  // namespace mac_link
