import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class ElgatoKeyLightPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Connection',
            icon_name: 'network-wired-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Elgato Key Light',
            description: 'Local network address of your Elgato Key Light.',
        });

        const hostRow = new Adw.EntryRow({
            title: 'Host / IP Address',
            text: settings.get_string('host'),
        });
        settings.bind('host', hostRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(hostRow);

        const portRow = new Adw.SpinRow({
            title: 'HTTP Port',
            subtitle: 'Default is 9123',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 65535,
                step_increment: 1,
                page_increment: 10,
                value: settings.get_int('port'),
            }),
        });
        portRow.connect('notify::value', () => {
            const val = Math.round(portRow.value);
            if (settings.get_int('port') !== val)
                settings.set_int('port', val);
        });
        settings.connect('changed::port', () => {
            const val = settings.get_int('port');
            if (Math.round(portRow.value) !== val)
                portRow.value = val;
        });
        group.add(portRow);

        page.add(group);
        window.add(page);
    }
}
