type AnalysisMode = 'onnx' | 'torch'

export async function getAnalysisMode(): Promise<AnalysisMode | null> {
  try {
    const mode = await (window as any).__TAURI__?.core?.invoke('get_analysis_mode')
    return mode === 'onnx' || mode === 'torch' ? mode : null
  } catch { return null }
}

export async function setAnalysisMode(mode: AnalysisMode): Promise<void> {
  const core = (window as any).__TAURI__?.core
  if (!core?.invoke) throw new Error('Смена режима доступна в приложении Mango Music')
  await core.invoke('set_analysis_mode', { mode })
}
