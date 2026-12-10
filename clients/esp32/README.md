# ESP32 relay counter

Counts one product each time a relay contact closes and sends the running total to the API.

## Wiring
Relay **COM** to **GND**, relay **NO** to **GPIO 27**. Dry contact only: never put mains or a 5/12/24 V signal on an ESP32 pin.

## Flash
1. Arduino IDE with the "esp32 by Espressif" board package.
2. In `production_counter/`, copy `secrets.example.h` to `secrets.h` and fill it in.
3. Open `production_counter.ino`, select your board and upload.
4. Serial Monitor at 115200: `send 3 -> HTTP 201` means the count was stored.

## Behaviour
- Sends at most every 10 seconds while the count changes, and every 5 minutes otherwise.
- The total is cumulative and saved on the ESP32. Production in a period is the difference between two rows.
- ESP32 connects to 2.4 GHz Wi-Fi only.
