import { EnvironmentStore } from './background/environment-store.js';
import { refreshDebuggerEnvironment } from './background/reconcile.js';
import { ALARM_NAME } from './background/platform.js';
import { updateGeolocation } from './background/location.js';
import { initializeExtension } from './background/lifecycle.js';
import './background/tab-events.js';
import './background/debugger-events.js';
import './background/messages.js';

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'precisionBoundary') {
    EnvironmentStore.read().then(state=>{
      const p=state.manualLocationConfig.precision;
      if(state.enabled && p?.position==='approximate' && ['hour','day'].includes(p.cadence))
        return refreshDebuggerEnvironment({reload:false});
    }).catch(error=>console.warn('位置周期更新未完全送达',error.message));
  }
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
