# Elgato Key Light Controls (Ubuntu / Linux)

Tools for controlling an Elgato Key Light over the local network (default `192.168.1.11:9123`) on Ubuntu / Linux:

- **GNOME Shell Extension (`gnome-extension/`)** — Native Ubuntu top-bar button with **one-click** access to a single unified popover containing power toggle, live brightness & color temperature sliders, and presets. Zero external dependencies.
- **Python CLI (`elgato` / `use-elgato.py`)** — Command-line utility for scripting and terminal control.

---

## GNOME Shell Extension (`gnome-extension`)

UUID: `elgato-key-light@local` · Targets GNOME Shell 45–51 (tested on Ubuntu 26.10 / GNOME Shell 51).

### Features

- **One-click top-bar popover** — Single unified menu directly under the top-bar icon:
  - **Power switch** (toggles without closing the popover so you can keep adjusting)
  - **Live Brightness slider** (0–100%, debounced HTTP updates)
  - **Live Color Temperature slider** (2900K–7000K in 50K steps)
  - **5 one-click preset tiles** with active-state highlighting
  - **Inline Refresh & Settings buttons** (Adwaita preferences window to configure host IP & port)
- **Quick top-bar icon shortcuts**:
  - **Left-click** → Open unified controls popover (auto-refreshes state from the light)
  - **Middle-click** → Toggle power on/off
  - **Scroll wheel** → Step brightness ±5%

### Default Presets

| Preset | Color Temperature | Brightness |
| :--- | :---: | :---: |
| **Warm** | 3000K | 25% |
| **Cozy** | 3500K | 45% |
| **Neutral** | 4500K | 65% |
| **Daylight** | 5600K | 80% |
| **Studio** | 6500K | 100% |

### Dependencies

**None** beyond standard Ubuntu Desktop — uses GNOME Shell's built-in GJS runtime, `Soup 3.0`, `St`/`Slider`, and `Adw` (for preferences).

### Packing, Installing & Updating

From the repository root:

```bash
gnome-extensions pack gnome-extension \
  --force \
  --out-dir=/tmp \
  --schema=schemas/org.gnome.shell.extensions.elgato-key-light.gschema.xml \
  --extra-source=elgatoClient.js \
  --extra-source=icons

gnome-extensions install --force /tmp/elgato-key-light@local.shell-extension.zip
```

- On **Wayland**, log out and log back in after first install so GNOME Shell loads the new extension.
- Enable or configure anytime with:
  ```bash
  gnome-extensions enable elgato-key-light@local
  gnome-extensions prefs elgato-key-light@local
  ```

---

## Python CLI (`elgato` / `use-elgato.py`)

Controls the same Key Light from the terminal using the local Python `venv`:

```bash
# Inspect current state
./elgato

# Turn on, set brightness to 60%, temperature to 4500K
./elgato --on -b 60 -t 4500

# Turn off
./elgato --off
```
