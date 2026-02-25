// background.js — handle icon click only
// Stream interception happens in the injected page script

chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.sendMessage(tab.id, { type: 'SR_TOGGLE_PANEL' }).catch(() => {});
});
