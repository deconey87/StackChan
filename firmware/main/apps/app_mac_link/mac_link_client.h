/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <stackchan/avatar/avatar/elements/emotion.h>
#include <cstdint>
#include <memory>
#include <string>

namespace mac_link {

enum class LinkState {
    NotConfigured,
    WifiNotSetUp,
    WifiConnecting,
    MacConnecting,
    Connected,
    Retrying,
    Failed,
};

enum class ListenState {
    Off,        // Taps are only reported
    Ready,      // A tap, the Mac or the wake word starts a recording
    Listening,  // The microphone records
    Thinking,   // The Mac works on an answer
};

struct HeadCommand {
    bool stop = true;
    int yaw   = 0;  // Degrees
    int pitch = 0;  // Degrees
};

// Only the latest value of each kind is kept. A changed revision marks a new one.
struct Snapshot {
    LinkState state    = LinkState::WifiConnecting;
    ListenState listen = ListenState::Off;
    bool wakes         = false;  // By the wake word, while Ready
    std::string text;
    uint32_t text_revision = 0;
    stackchan::avatar::Emotion emotion = stackchan::avatar::Emotion::Neutral;
    uint32_t emotion_revision          = 0;
    HeadCommand head;
    uint32_t head_revision = 0;
    bool speaking          = false;  // A speech with sound is in progress
    int mouth              = 0;      // For that sound, 0 to 100
};

/**
 * @brief Keeps a WebSocket to the Mac in its own task.
 *
 * The task never touches UI. The app polls snapshot() from its own loop. The
 * task owns its state, so it can outlive this object while a connection
 * attempt is still blocking.
 */
class MacLinkClient {
public:
    MacLinkClient();
    ~MacLinkClient();

    void start();
    // Asks the task to close the socket and waits up to timeout_ms for it.
    void stop(uint32_t timeout_ms);
    Snapshot snapshot() const;
    // Safe to call from an LVGL event.
    void tap();

private:
    struct State;
    std::shared_ptr<State> _state;
};

}  // namespace mac_link
