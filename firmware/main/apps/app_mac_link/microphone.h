/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "wake_word.h"
#include <atomic>
#include <mutex>
#include <string>
#include <vector>

namespace mac_link {

/**
 * @brief Records one utterance at a time in a task of its own.
 *
 * It can also wait for the wake word first. What it hears until then is not kept.
 */
class Microphone {
public:
    enum class State {
        Off,
        Opening,
        Waiting,  // On, but only for the wake word
        Listening,
        // The microphone is off again in all of these.
        Ended,
        NoVoice,
        Cancelled,
        Failed,
    };

    // One task controls the microphone. It starts it only when it is off.
    explicit Microphone(WakeWord& wake_word) : _wake_word(wake_word)
    {
    }
    ~Microphone();

    // Waits for the speaker to be released first.
    // A follow-up is a recording that the Mac began. finish() ends it as NoVoice
    // when nobody has spoken yet.
    void start(bool is_follow_up);
    // Records as soon as it hears the wake word, or after begin().
    void wait_for_wake_word();
    void begin(bool is_follow_up);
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
    enum class Request { None, Begin, Finish, Cancel };

    WakeWord& _wake_word;
    std::atomic<State> _state{State::Off};
    std::atomic<Request> _request{Request::None};
    std::atomic<bool> _running{false};
    std::atomic<bool> _is_follow_up{false};
    std::atomic<bool> _waits{false};
    std::mutex _mutex;
    std::string _sound;

    void open();
    void run();
    State record();
    // Returns State::Listening once it may record.
    State wait(std::vector<int16_t>& chunk);
};

}  // namespace mac_link
