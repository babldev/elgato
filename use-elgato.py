#!/usr/bin/env python3

import asyncio
import argparse
from elgato import Elgato, State
from typing import Dict, Any

# --- Elgato Temperature Conversion Constants ---
# The Elgato API maps 2900K (warm) to 344 and 7000K (cool) to 143.
KELVIN_MIN = 2900
KELVIN_MAX = 7000
API_MIN = 143  # Corresponds to 7000K
API_MAX = 344  # Corresponds to 2900K
KELVIN_RANGE = KELVIN_MAX - KELVIN_MIN
API_RANGE = API_MAX - API_MIN
# -----------------------------------------------

def convert_kelvin_to_api(kelvin: int) -> int:
    """Converts Kelvin temperature (2900-7000) to the Elgato API value (344-143)."""
    
    # 1. Clamp the value to the valid Kelvin range
    clamped_kelvin = max(KELVIN_MIN, min(KELVIN_MAX, kelvin))
    if clamped_kelvin != kelvin:
        print(f"Note: Temperature {kelvin}K out of range. Clamping to {clamped_kelvin}K.")
    
    # 2. Calculate percentage in the Kelvin range (0.0 at 2900K, 1.0 at 7000K)
    percentage = (clamped_kelvin - KELVIN_MIN) / KELVIN_RANGE
    
    # 3. Map to the (reversed) API range
    api_value = API_MAX - (percentage * API_RANGE)
    return int(round(api_value))

def convert_api_to_kelvin(api_value: int) -> int:
    """Converts Elgato API temperature value (344-143) back to Kelvin (2900-7000)."""
    
    # 1. Clamp to the valid API range
    clamped_api = max(API_MIN, min(API_MAX, api_value))
    
    # 2. Calculate percentage in the (reversed) API range (0.0 at 344, 1.0 at 143)
    percentage = (API_MAX - clamped_api) / API_RANGE
    
    # 3. Map to the Kelvin range
    kelvin = KELVIN_MIN + (percentage * KELVIN_RANGE)
    return int(round(kelvin))

async def control_key_light(args: argparse.Namespace):
    """Controls the Elgato Key Light using command-line arguments."""
    try:
        async with Elgato(args.address) as elgato:
            
            # 1. Build the update payload from provided arguments
            update_payload: Dict[str, Any] = {}
            
            if args.on:
                update_payload["on"] = True
            elif args.off:
                update_payload["on"] = False
                
            if args.brightness is not None:
                update_payload["brightness"] = args.brightness
                
            if args.temp is not None:
                api_temp = convert_kelvin_to_api(args.temp)
                update_payload["temperature"] = api_temp
                print(f"Converting {args.temp}K to API value: {api_temp}")

            # 2. Send update only if arguments were provided
            if update_payload:
                print(f"Sending update to {args.address}: {update_payload}")
                await elgato.light(**update_payload)
            else:
                print(f"No actions specified. Fetching current state from {args.address}...")

            # 3. Get and display the final state
            state: State = await elgato.state()
            current_kelvin = convert_api_to_kelvin(state.temperature)
            print("---")
            print(f"**Current State ({args.address})**")
            print(f"  On:         {state.on}")
            print(f"  Brightness: {state.brightness}%")
            print(f"  Temperature: {current_kelvin}K (API: {state.temperature})")

    except Exception as e:
        print(f"An error occurred: {e}")
        print("Check if the light is on, connected to the network, and the IP/hostname is correct.")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Control an Elgato Key Light via the command line.",
        formatter_class=argparse.RawTextHelpFormatter
    )
    
    parser.add_argument(
        "address", 
        type=str, 
        help="Hostname (e.g., 'elgato.local') or IP address of the light."
    )
    
    # On/Off mutually exclusive group
    on_off_group = parser.add_mutually_exclusive_group()
    on_off_group.add_argument(
        "--on", 
        action="store_true", 
        help="Turn the light on."
    )
    on_off_group.add_argument(
        "--off", 
        action="store_true", 
        help="Turn the light off."
    )
    
    parser.add_argument(
        "-b", "--brightness", 
        type=int, 
        choices=range(0, 101),  # Validates input is 0-100
        metavar="[0-100]",
        help="Set brightness percentage (0-100)."
    )
    
    parser.add_argument(
        "-t", "--temp", 
        type=int, 
        metavar="[K]",
        help=f"Set color temperature in Kelvin.\n(Valid range: {KELVIN_MIN}K - {KELVIN_MAX}K)."
    )
    
    args = parser.parse_args()
    
    asyncio.run(control_key_light(args))
