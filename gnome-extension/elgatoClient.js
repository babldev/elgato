import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

export const KELVIN_MIN = 2900;
export const KELVIN_MAX = 7000;
export const API_MIN = 143; // 7000K
export const API_MAX = 344; // 2900K

export const PRESETS = [
    {name: 'Warm', kelvin: 3000, brightness: 25},
    {name: 'Cozy', kelvin: 3500, brightness: 45},
    {name: 'Neutral', kelvin: 4500, brightness: 65},
    {name: 'Daylight', kelvin: 5600, brightness: 80},
    {name: 'Studio', kelvin: 6500, brightness: 100},
];

/**
 * Converts Kelvin temperature (2900–7000) to the Elgato API value (344–143).
 * Matches the linear mapping used in `use-elgato.py`.
 */
export function kelvinToApi(kelvin) {
    const clamped = Math.max(KELVIN_MIN, Math.min(KELVIN_MAX, kelvin));
    const pct = (clamped - KELVIN_MIN) / (KELVIN_MAX - KELVIN_MIN);
    return Math.round(API_MAX - pct * (API_MAX - API_MIN));
}

/**
 * Converts Elgato API temperature value (344–143) back to Kelvin (2900–7000).
 * Matches the linear mapping used in `use-elgato.py`.
 */
export function apiToKelvin(apiValue) {
    const clamped = Math.max(API_MIN, Math.min(API_MAX, apiValue));
    const pct = (API_MAX - clamped) / (API_MAX - API_MIN);
    return Math.round(KELVIN_MIN + pct * (KELVIN_MAX - KELVIN_MIN));
}

export function buildUpdatePayload({on, brightness, kelvin}) {
    const light = {};
    if (on !== undefined)
        light.on = on ? 1 : 0;
    if (brightness !== undefined)
        light.brightness = Math.max(0, Math.min(100, Math.round(brightness)));
    if (kelvin !== undefined)
        light.temperature = kelvinToApi(kelvin);
    return {numberOfLights: 1, lights: [light]};
}

export function parseLightsResponse(jsonText) {
    const parsed = JSON.parse(jsonText);
    const light = parsed?.lights?.[0];
    if (!light)
        throw new Error('Elgato response contained no lights');

    const temperatureApi = Number(light.temperature);
    return {
        on: Boolean(light.on),
        brightness: Math.max(0, Math.min(100, Number(light.brightness))),
        temperatureApi,
        kelvin: apiToKelvin(temperatureApi),
    };
}

export class ElgatoClient {
    constructor(host, port) {
        this._host = host;
        this._port = port;
        this._session = new Soup.Session({timeout: 3});
        this._decoder = new TextDecoder('utf-8');
        this._encoder = new TextEncoder();
    }

    get hostLabel() {
        return `${this._host}:${this._port}`;
    }

    setEndpoint(host, port) {
        this._host = host;
        this._port = port;
    }

    _url() {
        return `http://${this._host}:${this._port}/elgato/lights`;
    }

    async getState(cancellable = null) {
        const msg = Soup.Message.new('GET', this._url());
        msg.request_headers.append('Accept', 'application/json');

        const bytes = await this._session.send_and_read_async(
            msg, GLib.PRIORITY_DEFAULT, cancellable);
        if (msg.status_code < 200 || msg.status_code >= 300)
            throw new Error(`HTTP ${msg.status_code}`);

        const text = this._decoder.decode(bytes.get_data());
        return parseLightsResponse(text);
    }

    async applyUpdate(update, cancellable = null) {
        const payload = buildUpdatePayload(update);
        if (Object.keys(payload.lights[0]).length === 0)
            return this.getState(cancellable);

        const msg = Soup.Message.new('PUT', this._url());
        msg.request_headers.append('Accept', 'application/json');
        const bodyBytes = new GLib.Bytes(this._encoder.encode(JSON.stringify(payload)));
        msg.set_request_body_from_bytes('application/json', bodyBytes);

        const bytes = await this._session.send_and_read_async(
            msg, GLib.PRIORITY_DEFAULT, cancellable);
        if (msg.status_code < 200 || msg.status_code >= 300)
            throw new Error(`HTTP ${msg.status_code}`);

        const text = this._decoder.decode(bytes.get_data()).trim();
        if (!text)
            return this.getState(cancellable);
        return parseLightsResponse(text);
    }

    destroy() {
        this._session.abort();
        this._session = null;
    }
}
