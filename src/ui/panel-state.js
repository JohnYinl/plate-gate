export { panelState };

// One instance per extension document. No browser storage or background state.
const panelState = {
  observationEpoch: 0,
  runtimeState: null,
  targetAllowed: false,
  uiState: null,
  target: null,
  preview: null,
  loadedPresetName: '',
  transferGeneration: 0,
  presetIdentityGeneration: 0,
  latestExternal: null,
  conflictGeneration: 0,
  configurationReadGeneration: 0,
  mapStylePreference: 'liberty',
  mapStyleGeneration: 0,
  mapStyleWrite: Promise.resolve(),
  mapStyleUnsaved: false,
  mapStoredPreference: null,
  mapReadState: 'unread',
  mapSaveState: 'idle',
  snapshotMap: null,
  applicationReport: null
};
