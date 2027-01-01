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

using namespace mooncake;
using namespace mac_link;
using namespace uitk::lvgl_cpp;

LV_FONT_DECLARE(BUILTIN_TEXT_FONT);

// Position of this app in main.cpp, without the launcher
static constexpr int _app_index = 8;

static constexpr uint32_t _color_light = 0x4FC3D9;
static constexpr uint32_t _color_dark  = 0x123C45;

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

    _client              = std::make_unique<MacLinkClient>();
    _shown_text_revision = 0;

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

    if (snapshot.state != _shown_state) {
        show_state(snapshot.state);
    }
    if (snapshot.text_revision != _shown_text_revision) {
        _shown_text_revision = snapshot.text_revision;
        _text->setText(snapshot.text);
    }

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
        _text.reset();
        _status.reset();
        _title.reset();
        _tap_area.reset();
        _panel.reset();
        _text_font.reset();
    }

    // Like the other network apps, restart to hand Wi-Fi back in a clean state.
    _client->stop(500);
    GetHAL().requestWarmReboot(_app_index);
}

void AppMacLink::build_view()
{
    _panel = std::make_unique<Container>(lv_screen_active());
    _panel->setSize(320, 240);
    _panel->align(LV_ALIGN_CENTER, 0, 0);
    _panel->setRadius(0);
    _panel->setBorderWidth(0);
    _panel->setPadding(0, 0, 0, 0);
    _panel->setBgColor(lv_color_hex(_color_dark));
    _panel->removeFlag(LV_OBJ_FLAG_SCROLLABLE);

    // Leaves the edges to the home and status bar swipes
    _tap_area = std::make_unique<Container>(_panel->get());
    _tap_area->setSize(320, 196);
    _tap_area->align(LV_ALIGN_CENTER, 0, 0);
    _tap_area->setRadius(0);
    _tap_area->setBorderWidth(0);
    _tap_area->setPadding(0, 0, 0, 0);
    _tap_area->setBgOpa(0);
    _tap_area->removeFlag(LV_OBJ_FLAG_SCROLLABLE);
    _tap_area->onClick().connect([this]() { _client->tap(); });

    _title = std::make_unique<Label>(_tap_area->get());
    _title->setTextFont(&MontserratSemiBold26);
    _title->setTextColor(lv_color_hex(_color_light));
    _title->align(LV_ALIGN_TOP_MID, 0, 4);
    _title->setText("Mac.Link");

    _status = std::make_unique<Label>(_tap_area->get());
    _status->setTextFont(&lv_font_montserrat_16);
    _status->align(LV_ALIGN_TOP_MID, 0, 38);

    _text_font = load_text_font();
    _text      = std::make_unique<Label>(_tap_area->get());
    _text->setTextFont(_text_font->font());
    _text->setTextColor(lv_color_hex(0xFFFFFF));
    _text->setTextAlign(LV_TEXT_ALIGN_CENTER);
    _text->setLongMode(LV_LABEL_LONG_MODE_DOTS);
    _text->setSize(296, 128);
    _text->align(LV_ALIGN_TOP_MID, 0, 66);
    _text->setText("");

    show_state(LinkState::WifiConnecting);
}

void AppMacLink::show_state(LinkState state)
{
    _shown_state = state;
    _status->setTextColor(lv_color_hex(state_color(state)));
    _status->setText(state_text(state));
}
