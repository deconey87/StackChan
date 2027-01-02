/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "wake_word.h"
#include "speech_buffer.h"
#include <assets.h>
#include <esp_ae_rate_cvt.h>
#include <esp_heap_caps.h>
#include <esp_wn_iface.h>
#include <esp_wn_models.h>
#include <model_path.h>
#include <mooncake_log.h>
#include <cstddef>
#include <memory>

namespace mac_link {

static const std::string _tag = "MacLink";

struct WakeWord::Engine {
    srmodel_list_t* models             = nullptr;
    const esp_wn_iface_t* net          = nullptr;
    model_iface_data_t* data           = nullptr;
    esp_ae_rate_cvt_handle_t resampler = nullptr;
    std::vector<int16_t> resampled;
    std::vector<int16_t> pending;
    size_t chunk_samples = 0;

    ~Engine()
    {
        if (resampler) {
            esp_ae_rate_cvt_close(resampler);
        }
        if (data) {
            net->destroy(data);
        }
        if (models) {
            esp_srmodel_deinit(models);
        }
    }

    bool load()
    {
        void* file  = nullptr;
        size_t size = 0;
        if (!Assets::GetInstance().GetAssetData("srmodels.bin", file, size)) {
            return false;
        }
        models = srmodel_load(file);
        // Another wake word would not be what the screen says.
        char* name = models ? esp_srmodel_filter(models, ESP_WN_PREFIX, "histackchan") : nullptr;
        net        = name ? esp_wn_handle_from_name(name) : nullptr;
        // The more sensitive mode needs to be heard less clearly, but errs more often.
        data = net ? net->create(name, DET_MODE_90) : nullptr;
        if (!data) {
            return false;
        }
        chunk_samples = net->get_samp_chunksize(data);

        esp_ae_rate_cvt_cfg_t config = {
            .src_rate        = SpeechSampleRate,
            .dest_rate       = static_cast<uint32_t>(net->get_samp_rate(data)),
            .channel         = 1,
            .bits_per_sample = 16,
            .complexity      = 2,
            .perf_type       = ESP_AE_RATE_CVT_PERF_TYPE_SPEED,
        };
        return esp_ae_rate_cvt_open(&config, &resampler) == ESP_AE_ERR_OK;
    }
};

WakeWord::WakeWord() = default;
WakeWord::~WakeWord() = default;

bool WakeWord::load()
{
    if (!_is_tried) {
        _is_tried   = true;
        auto engine = std::make_unique<Engine>();
        if (engine->load()) {
            _engine = std::move(engine);
        }
        mclog::tagInfo(_tag, "wake word: {}, free internal memory: {}", _engine ? "ready" : "not available",
                       heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    }
    return _engine != nullptr;
}

void WakeWord::reset()
{
    _engine->net->clean(_engine->data);
    esp_ae_rate_cvt_reset(_engine->resampler);
    _engine->pending.clear();
}

bool WakeWord::hears(std::vector<int16_t>& sound)
{
    auto& engine   = *_engine;
    uint32_t count = 0;
    esp_ae_rate_cvt_get_max_out_sample_num(engine.resampler, sound.size(), &count);
    engine.resampled.resize(count);
    if (esp_ae_rate_cvt_process(engine.resampler, sound.data(), sound.size(), engine.resampled.data(), &count) !=
        ESP_AE_ERR_OK) {
        return false;
    }
    auto& pending = engine.pending;
    pending.insert(pending.end(), engine.resampled.begin(), engine.resampled.begin() + count);
    bool is_heard = false;
    while (!is_heard && pending.size() >= engine.chunk_samples) {
        is_heard = engine.net->detect(engine.data, pending.data()) == WAKENET_DETECTED;
        pending.erase(pending.begin(), pending.begin() + engine.chunk_samples);
    }
    return is_heard;
}

}  // namespace mac_link
