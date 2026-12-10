// Production relay counter: counts one product each time the relay contact closes
// and sends the running total to the GellSoft API.
//
// Wiring: relay COM -> GND, relay NO -> GPIO 27. Dry contact only:
// never connect mains or a 5/12/24 V signal to the ESP32 pin.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>

#include "root_ca.h"
#include "secrets.h"  // copy secrets.example.h to secrets.h

const char *API_URL = "https://iotapi.gellsoft.com/v1/production";
const int RELAY_PIN = 27;
const uint32_t DEBOUNCE_MS = 50;           // contact must be stable this long
const uint32_t SEND_EVERY_MS = 10000;      // at most one send per 10 s
const uint32_t HEARTBEAT_MS = 5 * 60000;   // send even if nothing changed

Preferences store;
volatile uint32_t productionCount = 0;
uint32_t savedCount = 0;
uint32_t sentCount = 0;
bool everSent = false;
uint32_t lastTryMs = 0;
uint32_t lastSentMs = 0;

// Runs on its own, so no pulses are missed while a request is waiting.
void countTask(void *) {
  bool closed = digitalRead(RELAY_PIN) == LOW;
  bool lastRead = closed;
  uint32_t changedAt = millis();
  for (;;) {
    bool now = digitalRead(RELAY_PIN) == LOW;
    if (now != lastRead) {
      lastRead = now;
      changedAt = millis();
    } else if (now != closed && millis() - changedAt >= DEBOUNCE_MS) {
      closed = now;
      if (closed) productionCount = productionCount + 1;
    }
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

bool sendCount(uint32_t count) {
  WiFiClientSecure client;
  client.setCACert(ROOT_CA);
  HTTPClient http;
  http.setTimeout(10000);
  if (!http.begin(client, API_URL)) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-api-key", DEVICE_KEY);

  String body = String("{\"device_id\":\"") + DEVICE_ID + "\",\"production_count\":" + count + "}";
  int status = http.POST(body);
  Serial.printf("send %u -> HTTP %d\n", (unsigned)count, status);
  http.end();
  return status == 201;
}

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, INPUT_PULLUP);

  store.begin("production");
  productionCount = savedCount = store.getUInt("count", 0);
  xTaskCreate(countTask, "count", 2048, nullptr, 2, nullptr);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org");  // clock for certificate checks
}

void loop() {
  uint32_t count = productionCount;

  // Keep the total through power cuts (the last few seconds may be lost).
  static uint32_t lastSaveMs = 0;
  if (count != savedCount && millis() - lastSaveMs >= 5000) {
    store.putUInt("count", count);
    savedCount = count;
    lastSaveMs = millis();
  }

  bool due = !everSent || count != sentCount || millis() - lastSentMs >= HEARTBEAT_MS;
  if (due && WiFi.status() == WL_CONNECTED && millis() - lastTryMs >= SEND_EVERY_MS) {
    lastTryMs = millis();
    // The total is cumulative, so a failed send is covered by the next one.
    if (sendCount(count)) {
      everSent = true;
      sentCount = count;
      lastSentMs = millis();
    }
  }
  delay(100);
}
