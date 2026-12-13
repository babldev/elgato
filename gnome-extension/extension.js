import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {
    ElgatoClient,
    KELVIN_MAX,
    KELVIN_MIN,
    PRESETS,
    kelvinToApi,
} from './elgatoClient.js';

const MIN_SEND_INTERVAL_MS = 25;

const StayOpenSwitchItem = GObject.registerClass(
class StayOpenSwitchItem extends PopupMenu.PopupSwitchMenuItem {
    activate(_event) {
        if (this._switch.mapped)
            this.toggle();
    }
});

const TempSlider = GObject.registerClass(
class TempSlider extends Slider {
    vfunc_repaint() {
        const cr = this.get_context();
        const themeNode = this.get_theme_node();
        const [width, height] = this.get_surface_size();
        const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;

        const barHeight = this._barLevelHeight || 6;
        const radius = Math.min(width - 1, barHeight) / 2;
        const cy = height / 2;
        const left = radius + 0.5;
        const right = Math.max(left, width - radius - 0.5);

        // Full warm-to-cool spectrum pill track
        const gradient = rtl
            ? new Cairo.LinearGradient(width, 0, 0, 0)
            : new Cairo.LinearGradient(0, 0, width, 0);
        gradient.addColorStopRGBA(0.0, 0.96, 0.62, 0.24, 1.0); // 2900K warm amber
        gradient.addColorStopRGBA(0.48, 0.98, 0.96, 0.91, 1.0); // ~4900K neutral
        gradient.addColorStopRGBA(1.0, 0.42, 0.72, 1.0, 1.0); // 7000K cool daylight

        cr.newPath();
        cr.arc(left, cy, radius, Math.PI / 2, (3 * Math.PI) / 2);
        cr.arc(right, cy, radius, -Math.PI / 2, Math.PI / 2);
        cr.closePath();

        cr.setSource(gradient);
        cr.fillPreserve();

        // Subtle outline using theme foreground color (readable on both light & dark themes)
        const fg = themeNode.get_foreground_color();
        cr.setSourceRGBA(fg.red / 255.0, fg.green / 255.0, fg.blue / 255.0, 0.28);
        cr.setLineWidth(1.0);
        cr.stroke();

        // Native slider handle on top
        let handleX = this._handleRadius +
            (width - 2 * this._handleRadius) * this._value / this._maxValue;
        if (rtl)
            handleX = width - handleX;

        cr.setSourceColor(fg);
        cr.arc(handleX, cy, this._handleRadius, 0, Math.PI * 2);
        cr.fill();
        cr.$dispose();
    }
});

const ElgatoIndicator = GObject.registerClass(
class ElgatoIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Elgato Key Light', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._client = new ElgatoClient(
            this._settings.get_string('host'),
            this._settings.get_int('port')
        );

        this._cancellable = new Gio.Cancellable();
        this._state = null;
        this._offline = false;
        this._syncing = false;
        this._inBrightnessDrag = false;
        this._inTempDrag = false;
        this._updateInFlight = false;
        this._queuedUpdate = null;
        this._throttleTimerId = 0;
        this._lastSendTimeUs = 0;
        this._lastSentBrightness = null;
        this._lastSentTempApi = null;

        this._iconOn = Gio.icon_new_for_string(
            `${extension.path}/icons/elgato-light-on-symbolic.svg`);
        this._iconOff = Gio.icon_new_for_string(
            `${extension.path}/icons/elgato-light-off-symbolic.svg`);

        // Top-bar icon
        this._panelIcon = new St.Icon({
            gicon: this._iconOff,
            style_class: 'system-status-icon elgato-panel-icon-off',
        });
        this.add_child(this._panelIcon);

        // Limit PanelMenu.Button's built-in menu toggle to left-click,
        // and add middle-click power toggle + scroll wheel brightness.
        this._clickGesture?.set_required_button(Clutter.BUTTON_PRIMARY);

        const middleClick = new Clutter.ClickGesture({
            required_button: Clutter.BUTTON_MIDDLE,
            recognize_on_press: true,
        });
        middleClick.connect('recognize', () => {
            this._togglePower().catch(logError);
        });
        this.add_action(middleClick);

        const scrollController = new Clutter.ScrollController({
            flags: Clutter.ScrollControllerFlags.DISCRETE |
                Clutter.ScrollControllerFlags.SCROLL_VERTICAL,
        });
        scrollController.connect('scroll', (_c, _sprite, _source, _dx, dy) => {
            if (dy !== 0)
                this._stepBrightness(dy < 0 ? 5 : -5).catch(logError);
        });
        this.add_action(scrollController);

        this._buildMenu();

        this._settingsChangedId = this._settings.connect('changed', () => {
            this._client.setEndpoint(
                this._settings.get_string('host'),
                this._settings.get_int('port')
            );
            this._hostLabel.text = this._client.hostLabel;
            this._refreshState().catch(logError);
        });

        this._menuOpenId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._refreshState().catch(logError);
        });

        this._refreshState().catch(logError);
    }

    _buildMenu() {
        // 1. Power switch row (stays open when toggled so sliders stay usable)
        this._powerItem = new StayOpenSwitchItem('Elgato Key Light', false, {
            style_class: 'elgato-menu-header-item',
        });
        this._powerToggledId = this._powerItem.connect('toggled', (_item, state) => {
            if (!this._syncing)
                this._enqueueUpdate({on: state});
        });
        this.menu.addMenuItem(this._powerItem);

        // 2. Inline offline/error banner (hidden when connected)
        this._errorItem = new PopupMenu.PopupMenuItem('', {
            style_class: 'elgato-error-item',
        });
        this._errorItem.visible = false;
        this._errorItem.connect('activate', () => {
            this._refreshState().catch(logError);
        });
        this.menu.addMenuItem(this._errorItem);

        // 3. Brightness slider
        const brightnessItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'elgato-slider-item',
        });
        const brightnessBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style_class: 'elgato-slider-container',
        });
        const brightnessHdr = new St.BoxLayout({
            x_expand: true,
            style_class: 'elgato-slider-header',
        });
        brightnessHdr.add_child(new St.Label({
            text: 'Brightness',
            x_expand: true,
            style_class: 'elgato-slider-title',
        }));
        this._brightnessLabel = new St.Label({
            text: '50%',
            style_class: 'elgato-slider-value',
        });
        brightnessHdr.add_child(this._brightnessLabel);

        const brightnessRow = new St.BoxLayout({
            x_expand: true,
            style_class: 'elgato-slider-row',
        });
        brightnessRow.add_child(new St.Icon({
            icon_name: 'display-brightness-symbolic',
            style_class: 'elgato-slider-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._brightnessSlider = new Slider(0.5);
        this._brightnessSlider.accessible_name = 'Brightness';
        this._brightnessSlider.add_style_class_name('elgato-slider');
        const brightnessSliderBin = new St.Bin({
            style_class: 'slider-bin',
            child: this._brightnessSlider,
            reactive: true,
            can_focus: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        brightnessRow.add_child(brightnessSliderBin);

        brightnessBox.add_child(brightnessHdr);
        brightnessBox.add_child(brightnessRow);
        brightnessItem.add_child(brightnessBox);
        this.menu.addMenuItem(brightnessItem);

        this._brightnessSliderId = this._brightnessSlider.connect('notify::value', () => {
            const pct = Math.round(this._brightnessSlider.value * 100);
            this._brightnessLabel.text = `${pct}%`;
            if (!this._syncing)
                this._enqueueBrightness(pct);
        });
        this._brightnessSlider.connect('drag-begin', () => {
            this._inBrightnessDrag = true;
        });
        this._brightnessSlider.connect('drag-end', () => {
            this._inBrightnessDrag = false;
            const pct = Math.round(this._brightnessSlider.value * 100);
            this._enqueueBrightness(pct, true);
        });

        // 4. Color temperature slider
        const tempItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'elgato-slider-item',
        });
        const tempBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style_class: 'elgato-slider-container',
        });
        const tempHdr = new St.BoxLayout({
            x_expand: true,
            style_class: 'elgato-slider-header',
        });
        tempHdr.add_child(new St.Label({
            text: 'Color Temperature',
            x_expand: true,
            style_class: 'elgato-slider-title',
        }));
        this._tempLabel = new St.Label({
            text: '4500 K',
            style_class: 'elgato-slider-value',
        });
        tempHdr.add_child(this._tempLabel);

        const tempRow = new St.BoxLayout({
            x_expand: true,
            style_class: 'elgato-slider-row',
        });
        tempRow.add_child(new St.Icon({
            icon_name: 'night-light-symbolic',
            style_class: 'elgato-slider-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._tempSlider = new TempSlider(0.4);
        this._tempSlider.accessible_name = 'Color Temperature';
        this._tempSlider.add_style_class_name('elgato-slider');
        const tempSliderBin = new St.Bin({
            style_class: 'slider-bin',
            child: this._tempSlider,
            reactive: true,
            can_focus: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        tempRow.add_child(tempSliderBin);

        const tempEnds = new St.BoxLayout({
            x_expand: true,
            style_class: 'elgato-temp-ends',
        });
        tempEnds.add_child(new St.Label({
            text: 'Warm (2900K)',
            x_expand: true,
            style_class: 'elgato-caption',
        }));
        tempEnds.add_child(new St.Label({
            text: 'Cool (7000K)',
            style_class: 'elgato-caption',
        }));

        tempBox.add_child(tempHdr);
        tempBox.add_child(tempRow);
        tempBox.add_child(tempEnds);
        tempItem.add_child(tempBox);
        this.menu.addMenuItem(tempItem);

        this._tempSliderId = this._tempSlider.connect('notify::value', () => {
            const kelvin = this._sliderValueToKelvin(this._tempSlider.value);
            this._tempLabel.text = `${kelvin} K`;
            if (!this._syncing)
                this._enqueueTemp(kelvin);
        });
        this._tempSlider.connect('drag-begin', () => {
            this._inTempDrag = true;
        });
        this._tempSlider.connect('drag-end', () => {
            this._inTempDrag = false;
            const kelvin = this._sliderValueToKelvin(this._tempSlider.value);
            this._enqueueTemp(kelvin, true);
        });

        // 5. Presets grid
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const presetsItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'elgato-presets-item',
        });
        const presetsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style_class: 'elgato-presets-container',
        });

        this._presetButtons = [];
        for (let i = 0; i < PRESETS.length; i += 2) {
            const row = new St.BoxLayout({
                x_expand: true,
                style_class: 'elgato-presets-row',
            });
            for (const preset of PRESETS.slice(i, i + 2)) {
                const btnContent = new St.BoxLayout({
                    orientation: Clutter.Orientation.VERTICAL,
                    x_align: Clutter.ActorAlign.CENTER,
                });
                btnContent.add_child(new St.Label({
                    text: preset.name,
                    x_align: Clutter.ActorAlign.CENTER,
                    style_class: 'elgato-preset-name',
                }));
                btnContent.add_child(new St.Label({
                    text: `${preset.kelvin}K · ${preset.brightness}%`,
                    x_align: Clutter.ActorAlign.CENTER,
                    style_class: 'elgato-preset-meta',
                }));

                const btn = new St.Button({
                    child: btnContent,
                    style_class: 'button elgato-preset-button',
                    x_expand: true,
                    can_focus: true,
                });
                btn.connect('clicked', () => {
                    const optimistic = {
                        on: true,
                        brightness: preset.brightness,
                        kelvin: preset.kelvin,
                        temperatureApi: kelvinToApi(preset.kelvin),
                    };
                    this._applyState(optimistic);
                    this._enqueueUpdate({
                        on: true,
                        brightness: preset.brightness,
                        kelvin: preset.kelvin,
                    });
                });
                row.add_child(btn);
                this._presetButtons.push({preset, btn});
            }
            presetsBox.add_child(row);
        }

        presetsItem.add_child(presetsBox);
        this.menu.addMenuItem(presetsItem);

        // 6. Subtle footer with host label + Refresh & Settings buttons
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const footerItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });
        const footerRow = new St.BoxLayout({
            x_expand: true,
            style_class: 'elgato-footer-row',
        });
        this._hostLabel = new St.Label({
            text: this._client.hostLabel,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'elgato-caption',
        });
        footerRow.add_child(this._hostLabel);

        const refreshBtn = new St.Button({
            child: new St.Icon({
                icon_name: 'view-refresh-symbolic',
                icon_size: 14,
            }),
            style_class: 'icon-button elgato-icon-button',
            accessible_name: 'Refresh state',
            can_focus: true,
        });
        refreshBtn.connect('clicked', () => {
            this._refreshState().catch(logError);
        });
        footerRow.add_child(refreshBtn);

        const prefsBtn = new St.Button({
            child: new St.Icon({
                icon_name: 'emblem-system-symbolic',
                icon_size: 14,
            }),
            style_class: 'icon-button elgato-icon-button',
            accessible_name: 'Extension Settings',
            can_focus: true,
        });
        prefsBtn.connect('clicked', () => {
            this.menu.close();
            this._extension.openPreferences();
        });
        footerRow.add_child(prefsBtn);

        footerItem.add_child(footerRow);
        this.menu.addMenuItem(footerItem);
    }

    _formatDisplayKelvin(kelvin) {
        const rounded = Math.round(kelvin / 50) * 50;
        return `${Math.max(KELVIN_MIN, Math.min(KELVIN_MAX, rounded))} K`;
    }

    _sliderValueToKelvin(val) {
        const raw = KELVIN_MIN + val * (KELVIN_MAX - KELVIN_MIN);
        const snapped = Math.round(raw / 50) * 50;
        return Math.max(KELVIN_MIN, Math.min(KELVIN_MAX, snapped));
    }

    _kelvinToSliderValue(kelvin) {
        const clamped = Math.max(KELVIN_MIN, Math.min(KELVIN_MAX, kelvin));
        return (clamped - KELVIN_MIN) / (KELVIN_MAX - KELVIN_MIN);
    }

    _enqueueBrightness(pct, force = false) {
        if (!force && pct === this._lastSentBrightness && this._queuedUpdate?.brightness === undefined)
            return;
        this._enqueueUpdate({brightness: pct});
    }

    _enqueueTemp(kelvin, force = false) {
        const apiVal = kelvinToApi(kelvin);
        if (!force && apiVal === this._lastSentTempApi && this._queuedUpdate?.kelvin === undefined)
            return;
        this._enqueueUpdate({kelvin});
    }

    _enqueueUpdate(partial) {
        this._queuedUpdate = {...(this._queuedUpdate ?? {}), ...partial};
        this._pumpQueue();
    }

    _pumpQueue() {
        if (this._updateInFlight || !this._queuedUpdate)
            return;

        if (this._throttleTimerId)
            return;

        const nowUs = GLib.get_monotonic_time();
        const elapsedMs = (nowUs - this._lastSendTimeUs) / 1000;
        const remainingMs = MIN_SEND_INTERVAL_MS - elapsedMs;

        if (remainingMs > 1) {
            this._throttleTimerId = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT, Math.ceil(remainingMs), () => {
                    this._throttleTimerId = 0;
                    this._pumpQueue();
                    return GLib.SOURCE_REMOVE;
                });
            return;
        }

        const update = this._queuedUpdate;
        this._queuedUpdate = null;
        if (update.brightness !== undefined)
            this._lastSentBrightness = update.brightness;
        if (update.kelvin !== undefined)
            this._lastSentTempApi = kelvinToApi(update.kelvin);

        this._lastSendTimeUs = nowUs;
        this._updateInFlight = true;

        this._sendUpdate(update)
            .catch(logError)
            .finally(() => {
                this._updateInFlight = false;
                this._pumpQueue();
            });
    }

    async _togglePower() {
        if (!this._state)
            await this._refreshState();
        const currentOn = this._queuedUpdate?.on ?? this._state?.on ?? false;
        this._enqueueUpdate({on: !currentOn});
    }

    async _stepBrightness(delta) {
        if (!this._state)
            await this._refreshState();
        const base = this._queuedUpdate?.brightness ?? this._state?.brightness ?? 50;
        const next = Math.max(0, Math.min(100, base + delta));
        this._enqueueUpdate({on: true, brightness: next});
    }

    async _refreshState() {
        try {
            const state = await this._client.getState(this._cancellable);
            this._offline = false;
            if (!this._updateInFlight && !this._queuedUpdate)
                this._applyState(state);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                this._setOffline(e.message ?? String(e));
        }
    }

    async _sendUpdate(update) {
        try {
            const state = await this._client.applyUpdate(update, this._cancellable);
            this._offline = false;
            // Only sync widgets back from the device once no newer interaction is queued.
            if (!this._queuedUpdate)
                this._applyState(state);
            else
                this._state = state;
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                this._setOffline(e.message ?? String(e));
        }
    }

    _setOffline(reason) {
        this._offline = true;
        this._errorItem.label.text = `Offline (${this._client.hostLabel}) — click to retry`;
        this._errorItem.visible = true;
        this._panelIcon.gicon = this._iconOff;
        this._panelIcon.style_class = 'system-status-icon elgato-panel-icon-offline';
        console.debug(`[elgato-key-light] offline: ${reason}`);
    }

    _applyState(state) {
        this._state = state;
        this._lastSentBrightness = state.brightness;
        this._lastSentTempApi = state.temperatureApi;
        this._errorItem.visible = false;

        this._panelIcon.gicon = state.on ? this._iconOn : this._iconOff;
        this._panelIcon.style_class = state.on
            ? 'system-status-icon'
            : 'system-status-icon elgato-panel-icon-off';

        this._syncing = true;
        try {
            this._powerItem.setToggleState(state.on);

            if (!this._inBrightnessDrag) {
                this._brightnessSlider.block_signal_handler(this._brightnessSliderId);
                this._brightnessSlider.value = state.brightness / 100;
                this._brightnessSlider.unblock_signal_handler(this._brightnessSliderId);
                this._brightnessLabel.text = `${state.brightness}%`;
            }

            if (!this._inTempDrag) {
                this._tempSlider.block_signal_handler(this._tempSliderId);
                this._tempSlider.value = this._kelvinToSliderValue(state.kelvin);
                this._tempSlider.unblock_signal_handler(this._tempSliderId);
                this._tempLabel.text = this._formatDisplayKelvin(state.kelvin);
            }
        } finally {
            this._syncing = false;
        }

        for (const {preset, btn} of this._presetButtons) {
            const active = state.on &&
                state.brightness === preset.brightness &&
                Math.abs(state.kelvin - preset.kelvin) <= 40;
            if (active)
                btn.add_style_class_name('default');
            else
                btn.remove_style_class_name('default');
        }
    }

    destroy() {
        if (this._throttleTimerId) {
            GLib.source_remove(this._throttleTimerId);
            this._throttleTimerId = 0;
        }
        this._queuedUpdate = null;
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        if (this._menuOpenId) {
            this.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }
        this._cancellable.cancel();
        this._client.destroy();
        super.destroy();
    }
});

export default class ElgatoKeyLightExtension extends Extension {
    enable() {
        this._indicator = new ElgatoIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
