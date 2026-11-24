import { parse } from 'cookie-es'

export default defineNuxtPlugin(async () => {
  const { auth, fetchMe } = useAuth()
  const { initialAppNav } = useMenu()
  const { jwtKeyName, refreshJwtKeyName } = useConfiguration()

  if (auth.value)
    return

  const requestHeaders = useRequestHeaders(['cookie'])
  if (!requestHeaders.cookie)
    return

  const cookies = parse(requestHeaders.cookie)
  // backend names auth cookies with a per-user suffix: _session_<userId>, _slid_<userId>
  const hasAuthCookie = Object.keys(cookies).some(k => k.startsWith(jwtKeyName as string) || k.startsWith(refreshJwtKeyName as string))
  if (!hasAuthCookie)
    return

  const user = await fetchMe()

  if (user) {
    await initialAppNav()
  }
})
