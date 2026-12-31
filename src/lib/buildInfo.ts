/** The build as one line for Settings: "0.1.0 · 50abc0f · main" (#288) */
export function formatBuildInfo(info: BuildInfo): string {
  const parts = [info.version, info.commit ?? 'commit unknown']
  if (info.branch) parts.push(info.branch)
  if (info.dirty) parts.push('uncommitted changes')
  return parts.join(' · ')
}
