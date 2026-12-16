import { ALARM_NAME } from './background/platform.js';
import { updateGeolocation } from './background/location.js';
import { initializeExtension } from './background/lifecycle.js';
import './background/tab-events.js';
import './background/debugger-events.js';
import './background/messages.js';

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    updateGeolocation();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  // v1.9.2：30 分钟一次足够——出口 IP 不会分钟级变动，1 分钟轮询只会打爆 Geo API 免费配额
  // （unchanged 短路在 fetch 之后，请求照发）并每分钟制造一次 SW 冷启动
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  initializeExtension();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  initializeExtension();
});
initializeExtension();
