/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <atomic>
#include <mutex>
#include <string>

namespace mac_link {

/**
 * @brief Records one utterance at a time in a task of its own.
 */
class Microphone {
public:
    enum class State {
        Off,
        Opening,
        Listening,
        // The microphone is off again in all of these.
        Ended,
        NoVoice,
        Cancelled,
        Failed,
    };

    ~Microphone();

    // Waits for the speaker to be released first. Ignored while recording.
    // A follow-up is a recording that the Mac began. finish() ends it as NoVoice
    // when nobody has spoken yet.
    void start(bool is_follow_up);
    void finish();
    void cancel();
    // Cancels and waits until the microphone is off.
    void stop();

    State state() const
    {
        return _state;
    }
    // The sound since the last call, in the format of the speech. Read the
    // state first: what comes after a final state is complete.
    std::string take();

private:
    enum class Request { None, Finish, Cancel };

    std::atomic<State> _state{State::Off};
    std::atomic<Request> _request{Request::None};
    std::atomic<bool> _running{false};
    std::atomic<bool> _is_follow_up{false};
    std::mutex _mutex;
    std::string _sound;

    void run();
    State record();
};

}  // namespace mac_link
