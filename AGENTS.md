# AGENTS.md

## Project Overview

This repository contains tools for controlling an Elgato Key Light (`192.168.1.11`, port `9123`) on Ubuntu.

- `elgato` — Bash wrapper invoking `use-elgato.py` via the local `venv`.
- `use-elgato.py` — Python CLI controlling on/off state, brightness (0–100%), and color temperature (2900K–7000K, mapped to Elgato API mired values 344–143).
- `gnome-extension/` — Native GNOME Shell extension (`elgato-key-light@local`, GJS + Soup 3.0 + Adwaita prefs) providing one-click top-bar access to power, brightness/temperature sliders, and presets.

## Development Rules

1. **No unapproved dependencies**: Do not install any system packages, Python packages, or third-party dependencies without explicit user approval.
2. **Reputable dependencies only**: When dependencies are needed, only recommend well-known, reputable, actively maintained packages.
3. **No unapproved language or framework choices**: Always propose and get explicit user approval before selecting a programming language, GUI toolkit, or framework for new components.
