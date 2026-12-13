# Elgato Key Light for Ubuntu / GNOME

A lightweight GNOME Shell top-bar extension for controlling an Elgato Key Light over your local network. Zero external dependencies.

<img src="docs/demo.png" width="330" alt="Elgato Key Light GNOME Shell Extension">

*Top-bar shortcuts: **left-click** opens controls, **middle-click** toggles power, **scroll** adjusts brightness ±5%.*

## Install

Supports GNOME Shell 45–51 (tested on Ubuntu 26.10 / GNOME Shell 51).

```bash
git clone https://github.com/babldev/elgato.git
cd elgato

gnome-extensions pack gnome-extension \
  --force \
  --out-dir=/tmp \
  --schema=schemas/org.gnome.shell.extensions.elgato-key-light.gschema.xml \
  --extra-source=elgatoClient.js \
  --extra-source=icons

gnome-extensions install --force /tmp/elgato-key-light@local.shell-extension.zip
```

On **Wayland**, log out and back in once so GNOME Shell discovers the new extension, then enable it:

```bash
gnome-extensions enable elgato-key-light@local
```

Click the gear icon in the popover (or run `gnome-extensions prefs elgato-key-light@local`) to set your Key Light's IP address and port (default `192.168.1.11:9123`).

---

*A small Python CLI is also included in [cli/](cli/) for terminal or script use (`./cli/elgato --help`).*
