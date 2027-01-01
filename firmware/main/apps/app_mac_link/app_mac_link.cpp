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

using namespace mooncake;
using namespace uitk::lvgl_cpp;

AppMacLink::AppMacLink()
{
    setAppInfo().name = "Mac.Link";
    // No icon yet, the launcher shows the name on the theme color
    static uint32_t theme_color = 0x4FC3D9;
    setAppInfo().userData       = (void*)&theme_color;
}

void AppMacLink::onCreate()
{
    mclog::tagInfo(getAppInfo().name, "on create");
}

void AppMacLink::onOpen()
{
    mclog::tagInfo(getAppInfo().name, "on open");

    LvglLockGuard lock;

    _panel = std::make_unique<Container>(lv_screen_active());
    _panel->setSize(320, 240);
    _panel->align(LV_ALIGN_CENTER, 0, 0);
    _panel->setRadius(0);
    _panel->setBorderWidth(0);
    _panel->setBgColor(lv_color_hex(0x123C45));
    _panel->removeFlag(LV_OBJ_FLAG_SCROLLABLE);

    _title = std::make_unique<Label>(_panel->get());
    _title->setTextFont(&MontserratSemiBold26);
    _title->setTextColor(lv_color_hex(0x4FC3D9));
    _title->align(LV_ALIGN_CENTER, 0, 0);
    _title->setText("Mac.Link");

    view::create_home_indicator([this]() { close(); }, 0x4FC3D9, 0x123C45);
    view::create_status_bar(0x4FC3D9, 0x123C45);
}

void AppMacLink::onRunning()
{
    LvglLockGuard lock;

    view::update_home_indicator();
    view::update_status_bar();
}

void AppMacLink::onClose()
{
    mclog::tagInfo(getAppInfo().name, "on close");

    LvglLockGuard lock;

    view::destroy_home_indicator();
    view::destroy_status_bar();
    _title.reset();
    _panel.reset();
}
