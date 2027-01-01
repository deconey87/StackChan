/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "app_mac_link.h"
#include <hal/hal.h>
#include <mooncake.h>
#include <mooncake_log.h>
#include <assets/assets.h>
#include <apps/common/common.h>
#include <assets.h>
#include <algorithm>

using namespace mooncake;
using namespace mac_link;
using namespace uitk::lvgl_cpp;
using namespace stackchan;

LV_FONT_DECLARE(BUILTIN_TEXT_FONT);

// Position of this app in main.cpp, without the launcher
static constexpr int _app_index = 8;

static constexpr uint32_t _color_light = 0x4FC3D9;
static constexpr uint32_t _color_dark  = 0x123C45;

// The firmware calls 150 of 1000 a natural speed. The Mac cannot change it.
static constexpr int _head_speed                 = 150;
static constexpr uint32_t _head_min_interval_ms = 200;

// The fonts in the assets partition cover Japanese, the built-in one does not.
// Its name depends on the release that wrote the partition.
static std::unique_ptr<LvglFont> load_text_font()
{
    for (const char* name : {"font_noto_sans_common_20_4.bin", "font_puhui_common_20_4.bin"}) {
        void* data  = nullptr;
        size_t size = 0;
        if (Assets::GetInstance().GetAssetData(name, data, size)) {
            auto font = std::make_unique<LvglCBinFont>(data);
            if (font->font() != nullptr) {
                return font;
            }
        }
    }
    return std::make_unique<LvglBuiltInFont>(&BUILTIN_TEXT_FONT);
}

static const char* state_text(LinkState state)
{
    switch (state) {
        case LinkState::NotConfigured:
            return "Mac address is not set";
        case LinkState::WifiNotSetUp:
            return "Wi-Fi is not set up";
        case LinkState::WifiConnecting:
            return "Connecting to Wi-Fi...";
        case LinkState::MacConnecting:
            return "Connecting to Mac...";
        case LinkState::Connected:
            return "Connected";
        case LinkState::Retrying:
            return "Disconnected, retrying...";
        case LinkState::Failed:
            return "Could not start";
    }
    return "";
}

static uint32_t state_color(LinkState state)
{
    switch (state) {
        case LinkState::Connected:
            return 0x3DDC97;
        case LinkState::WifiConnecting:
        case LinkState::MacConnecting:
            return 0xC8C8C8;
        default:
            return 0xF4A354;
    }
}

AppMacLink::AppMacLink()
{
    setAppInfo().name = "Mac.Link";
    // No icon yet, the launcher shows the name on the theme color
    static uint32_t theme_color = _color_light;
    setAppInfo().userData       = (void*)&theme_color;
}

void AppMacLink::onCreate()
{
    mclog::tagInfo(getAppInfo().name, "on create");
}

void AppMacLink::onOpen()
{
    mclog::tagInfo(getAppInfo().name, "on open");

    _client                 = std::make_unique<MacLinkClient>();
    _shown_text_revision    = 0;
    _shown_emotion_revision = 0;
    _done_head_revision     = 0;
    _last_move_tick         = 0;
    _speech_duration_ms     = 0;
    _speaking_modifier_id   = -1;
    _has_voice              = false;
    _mouth                  = 0;

    {
        LvglLockGuard lock;

        build_view();
        view::create_home_indicator([this]() { close(); }, _color_light, _color_dark);
        view::create_status_bar(_color_light, _color_dark);
    }

    _client->start();
}

void AppMacLink::onRunning()
{
    const auto snapshot = _client->snapshot();

    LvglLockGuard lock;

    if (snapshot.state != _shown_state || snapshot.listen != _shown_listen) {
        if (_shown_state == LinkState::Connected && snapshot.state != LinkState::Connected) {
            GetStackChan().motion().stop();
        }
        // The last answer is over when the next question begins.
        if (snapshot.listen == ListenState::Listening) {
            _speech_duration_ms = 1;
        }
        show_state(snapshot.state, snapshot.listen);
    }
    if (snapshot.text_revision != _shown_text_revision) {
        _shown_text_revision = snapshot.text_revision;
        show_speech(snapshot.text);
    }
    update_voice(snapshot);
    update_speech();
    if (snapshot.emotion_revision != _shown_emotion_revision) {
        _shown_emotion_revision = snapshot.emotion_revision;
        show_emotion(snapshot.emotion);
    }
    update_head(snapshot);

    GetStackChan().update();

    view::update_home_indicator();
    view::update_status_bar();
}

void AppMacLink::onClose()
{
    mclog::tagInfo(getAppInfo().name, "on close");

    {
        LvglLockGuard lock;

        view::destroy_home_indicator();
        view::destroy_status_bar();
        // The servos follow small steps sent by update(), so the head stops here.
        GetStackChan().clearModifiers();
        _status.reset();
        _tap_area.reset();
        GetStackChan().resetAvatar();
        _text_font.reset();
    }

    // Like the other network apps, restart to hand Wi-Fi back in a clean state.
    _client->stop(500);
    GetHAL().requestWarmReboot(_app_index);
}

void AppMacLink::build_view()
{
    _text_font = load_text_font();

    auto avatar = std::make_unique<avatar::DefaultAvatar>();
    avatar->init(lv_screen_active(), _text_font->font());
    auto* panel = avatar->getPanel()->get();

    // Leaves the edges to the home and status bar swipes
    _tap_area = std::make_unique<Container>(panel);
    _tap_area->setSize(320, 196);
    _tap_area->align(LV_ALIGN_CENTER, 0, 0);
    _tap_area->setRadius(0);
    _tap_area->setBorderWidth(0);
    _tap_area->setPadding(0, 0, 0, 0);
    _tap_area->setBgOpa(0);
    _tap_area->removeFlag(LV_OBJ_FLAG_SCROLLABLE);
    _tap_area->onClick().connect([this]() { _client->tap(); });

    _status = std::make_unique<Label>(panel);
    _status->setRadius(12);
    _status->setPadding(2, 2, 12, 12);
    _status->align(LV_ALIGN_TOP_MID, 0, 6);
    show_state(LinkState::WifiConnecting, ListenState::Off);

    // No idle motion: the head moves only when the Mac asks.
    auto& stackchan = GetStackChan();
    stackchan.attachAvatar(std::move(avatar));
    stackchan.addModifier(std::make_unique<BreathModifier>());
    _blink_modifier_id = stackchan.addModifier(std::make_unique<BlinkModifier>());
}

void AppMacLink::show_state(LinkState state, ListenState listen)
{
    _shown_state  = state;
    _shown_listen = listen;
    // Nobody should miss that the microphone is on.
    _status->setBgColor(lv_color_hex(0xD92D20));
    _status->setBgOpa(listen == ListenState::Listening ? LV_OPA_COVER : LV_OPA_TRANSP);
    _status->setTextFont(listen == ListenState::Off ? &lv_font_montserrat_16 : _text_font->font());
    switch (listen) {
        case ListenState::Off:
            _status->setTextColor(lv_color_hex(state_color(state)));
            _status->setText(state_text(state));
            break;
        case ListenState::Ready:
            _status->setTextColor(lv_color_hex(state_color(state)));
            _status->setText("タップして話す");
            break;
        case ListenState::Listening:
            _status->setTextColor(lv_color_hex(0xFFFFFF));
            _status->setText("聞いています");
            break;
        case ListenState::Thinking:
            _status->setTextColor(lv_color_hex(0xFFD166));
            _status->setText("考えています");
            break;
    }
}

void AppMacLink::show_speech(const std::string& text)
{
    // UTF-8 continuation bytes do not start a character.
    const auto chars = static_cast<uint32_t>(
        std::count_if(text.begin(), text.end(), [](char c) { return (c & 0xC0) != 0x80; }));

    auto& stackchan = GetStackChan();
    stackchan.avatar().setSpeech(text);
    _speech_start_tick = GetHAL().millis();
    // Long texts scroll through the bubble, which takes up to 10 seconds.
    _speech_duration_ms = 6000 + chars * 200;

    stackchan.removeModifier(_speaking_modifier_id);
    _speaking_modifier_id = -1;
    if (_has_voice) {
        return;
    }
    // The mouth only. The head belongs to the Mac.
    _speaking_modifier_id =
        stackchan.addModifier(std::make_unique<SpeakingModifier>(600 + chars * 120, 180, false));
}

void AppMacLink::update_speech()
{
    if (!_has_voice && _speech_duration_ms != 0 && GetHAL().millis() - _speech_start_tick >= _speech_duration_ms) {
        _speech_duration_ms = 0;
        GetStackChan().avatar().clearSpeech();
    }
}

// Moves the mouth with the sound and keeps the bubble until the sound ends.
void AppMacLink::update_voice(const Snapshot& snapshot)
{
    // The last sound is heard a little after the speech has been handed over.
    const bool has_voice = snapshot.speaking || (_has_voice && snapshot.mouth > 0);
    if (!has_voice && !_has_voice) {
        return;
    }

    auto& stackchan = GetStackChan();
    if (has_voice && !_has_voice) {
        stackchan.removeModifier(_speaking_modifier_id);
        _speaking_modifier_id = -1;
    }
    if (!has_voice && _speech_duration_ms != 0) {
        _speech_start_tick  = GetHAL().millis();
        _speech_duration_ms = 2000;
    }
    _has_voice = has_voice;
    // Closes more slowly than it opens, otherwise it flickers.
    _mouth = has_voice ? std::max(snapshot.mouth, _mouth * 7 / 10) : 0;
    stackchan.avatar().mouth().setWeight(_mouth);
}

void AppMacLink::show_emotion(avatar::Emotion emotion)
{
    auto& stackchan = GetStackChan();
    stackchan.avatar().setEmotion(emotion);
    // Otherwise a blink in progress would restore the eyes of the last emotion.
    if (auto* blink = static_cast<BlinkModifier*>(stackchan.getModifier(_blink_modifier_id))) {
        blink->resyncEyeWeights();
    }
}

void AppMacLink::update_head(const Snapshot& snapshot)
{
    if (snapshot.head_revision == _done_head_revision) {
        return;
    }
    // A command that was not carried out before the link ended is dropped.
    if (snapshot.state != LinkState::Connected) {
        _done_head_revision = snapshot.head_revision;
        return;
    }

    auto& motion = GetStackChan().motion();
    if (snapshot.head.stop) {
        motion.stop();
    } else {
        // Every new target restarts the move, so commands in quick succession are
        // thinned out. The latest one is carried out.
        if (GetHAL().millis() - _last_move_tick < _head_min_interval_ms) {
            return;
        }
        _last_move_tick = GetHAL().millis();
        motion.moveWithSpeed(snapshot.head.yaw * 10, snapshot.head.pitch * 10, _head_speed);
    }
    _done_head_revision = snapshot.head_revision;
}
