import type { AppException, AppNavigationMenuItem, RefreshTokenResponse, ResponseMessage } from '~/types/common'
import type { AppUser, LinkedAccount } from '~/types/models'
import type { FetchResponse } from 'ofetch';
import type { FetchOptions } from '#app';
import { parse, parseSetCookie } from 'cookie-es';
// let refreshPromise: Promise<RefreshTokenResponse> | null = null

/*
  try {
    const response = await api.raw<void>("/api/appUser/currentUserData", {
      method: "GET",
    });
    if (response && response?.status == 200) {
    }
  } catch (error) {
    console.error("Failed to fetch profile ", error);
  }
 try {
      const response = await api<ApiResponse<AppUser>>('/api/auth/login', {
        method: 'POST',
        body: {
          emailOrUsername: req.emailOrUsername,
          password: req.password,
          loginFrom: 'WEB',
          deviceId: deviceId,
        }
      });

      if (response && response.status == 200 && response.data) {
        setAuth(response.data);
      }

    } catch (error) {
      console.error('Failed', error);
    } finally {
      loading.value = false;
    }
*/
export const useApi = () => {
  const { apiBase, cdnBase, apiClient, isDevMode, isServer, refreshJwtKeyName } = useConfiguration()
  const localeCookie = useCookie('locale');
  // const toast = import.meta.client ? useToast() : null;
  const nuxtApp = useNuxtApp();
  const auth = useState<AppUser | null>('auth:user', () => null);
  const appNavigations = useState<AppNavigationMenuItem[]>('auth:navigations', () => []);
  const linkedAccounts = useState<LinkedAccount[]>('auth:linkedAccounts', () => []);
  const linkedAccountsFetched = useState<boolean>('auth:linkedAccountsFetched', () => false);


  const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : {};
  const event = import.meta.server ? useRequestEvent() : null;
  const responseCookies = new Map<string, string>();
  const getBaseHeaders = () => {
    return {
      'Accept-Apiclient': apiClient,
      'Accept-Language': localeCookie.value || 'en'
    }
  }

  const hasRefreshCookieOnServer = (): boolean => {
    if (!import.meta.server) {
      return true;
    }
    if (!requestHeaders.cookie) {
      return false;
    }
    const parsedCookies = parse(requestHeaders.cookie as string);
    return Boolean(refreshJwtKeyName && parsedCookies[refreshJwtKeyName as string]);
  }

  const handleLogout = async () => {
    nuxtApp._refreshPromise = null;
    auth.value = null;
    appNavigations.value = [];
    linkedAccounts.value = [];
    linkedAccountsFetched.value = false;
    if (import.meta.client) {
      await navigateTo('/auth/login')
    }
  }

  const baseFetch = $fetch.create({
    baseURL: apiBase as string,
    async onRequest({ options }) {
      options.headers = new Headers(options.headers)

      const baseHeaders = getBaseHeaders();
      for (const [key, value] of Object.entries(baseHeaders)) {
        options.headers.set(key, value);
      }

      // if (currentToken) {
      //   options.headers.set('Authorization', `Bearer ${currentToken.authenticationToken}`)
      // }
      options.credentials = options.credentials || 'include';
      if (import.meta.server && options.credentials === 'include') {
        if (!options.headers.has('cookie')) {
          if (requestHeaders.cookie) {
            options.headers.set('cookie', requestHeaders.cookie as string);
          }
        }
      }
    },
    async onResponse({ request, response, options }) {
      if (isDevMode() && !isServer()) {
        console.log("[fetch response]", { request, options, response });
      }
      if (response.status != 401 && response.status != 403) {
        // exeptionNotify(response);
        nuxtApp.runWithContext(() => exeptionNotify(response));
      }
    },
  })

  const exeptionNotify = (response: any) => {
    if (response && response._data) {
      if (isAppException(response._data)) {
        notifyMessage(response._data, response.status);
      } else if (isServerResponseMessage(response._data)) {
        notifyServerMessage(response._data, response.status);
      }
    }
  };

  const notifyMessage = (response: AppException | null, status: number): void => {
    if (import.meta.client && response && nuxtApp.$toast && (response.message || response.errors?.length)) {
      nuxtApp.$toast.add({
        title: h('span', { class: 'text-red-500 font-bold' }, response.message),
        description: response.errors?.length
          ? h(
            'ul',
            { class: 'list-disc list-inside space-y-1 mt-1 text-gray-600 dark:text-gray-300' },
            response.errors.map(errorText => h('li', errorText))
          )
          : undefined,
        icon: 'lucide:octagon-alert',
        color: 'error',
      })
    }
  };

  const notifyServerMessage = (response: ResponseMessage, status: number): void => {
    if (import.meta.client && nuxtApp.$toast && response && response.message) {
      nuxtApp.$toast.add({
        description: response.message,
        icon: status < 400  ? 'lucide:circle-check' : 'i-lucide-alert-circle',
        color: status < 400 ? 'success' : 'error',
      })
    }
  }

  // A central function for handling both normal and raw requests.
  const executeFetch = async <T = any, R extends boolean = false>(
    request: string,
    options: FetchOptions | undefined,
    isRaw: R
  ): Promise<R extends true ? FetchResponse<T> : T> => {

    // Define the method for calling Fetch.
    const callApi = (opts: any) => isRaw ? baseFetch.raw<T>(request, opts) : baseFetch<T>(request, opts);

    try {
      return (await callApi(options)) as any;
    } catch (error: any) {
      if (error.response?.status === 401) {
        if (import.meta.server && !hasRefreshCookieOnServer()) {
          await handleLogout();
          return Promise.reject(error);
        }

        // const currentToken = await getCurrentUserToken();
        // if (currentToken && currentToken.refreshToken) {
        if (!nuxtApp._refreshPromise) {

          const refreshHeaders = new Headers();

          Object.entries(getBaseHeaders()).forEach(([k, v]) => {
            refreshHeaders.set(k, v);
          });

          if (import.meta.server && requestHeaders.cookie) {
            refreshHeaders.set('cookie', requestHeaders.cookie as string);
          }

          nuxtApp._refreshPromise = $fetch<RefreshTokenResponse>('/api/auth/refreshToken', {
            baseURL: apiBase as string,
            method: 'POST',
            headers: refreshHeaders,
            credentials: 'include',
            body: {
              // data: {
              //   refreshToken: currentToken.refreshToken
              // }
            },
            onResponse({ response }) {

              if (!import.meta.server) {
                return;
              }
              if (!event) {
                return;
              }
              const cookies =
                (response.headers as any).getSetCookie?.() ??
                (response.headers.get('set-cookie')
                  ? [response.headers.get('set-cookie')!]
                  : []);

              if (cookies.length) {
                for (const cookie of cookies) {
                  // h3 v2 (Nitro 3): event.node is Node-only; event.res.headers works on every runtime
                  event.res.headers.append('set-cookie', cookie);
                  const parsed = parseSetCookie(cookie);
                  if (parsed) {

                    responseCookies.set(parsed.name, parsed.value);
                  }
                }
              }
            }
          }).then(async (res) => {
            if (isDevMode() && !isServer()) {
              console.warn("[refresh token] res", res);
            }
            // await setRefreshAuthenToken(res);
            return res;
          }).catch(async (err) => {
            await handleLogout();
            throw err;
          }).finally(() => {
            nuxtApp._refreshPromise = null;
          });
        }

        try {
          const newAccessToken = await nuxtApp._refreshPromise as RefreshTokenResponse;

          const retryOptions = { ...options };
          retryOptions.headers = new Headers(retryOptions.headers);

          // retryOptions.headers.set('Authorization', `Bearer ${newAccessToken.authenticationToken}`);
          if (import.meta.server) {
            const cookies = parse((requestHeaders.cookie as string) || '');

            for (const [name, value] of responseCookies) {
              cookies[name] = value;
            }
            retryOptions.headers.set(
              'cookie',
              Object.entries(cookies)
                .map(([k, v]) => `${k}=${v}`)
                .join('; ')
            );
          }

          return (await callApi(retryOptions)) as any;
        } catch (retryError) {
          return Promise.reject(retryError);
        }
      }

      return Promise.reject(error);
    }
  };

  // Calling the normal pattern.
  const customApiFetch = async <T = any>(
    request: string,
    options?: FetchOptions
  ) => {
    return executeFetch<T, false>(request, options, false);
  }

  // Using the raw format to extract the full response data.
  customApiFetch.raw = async <T = any>(
    request: string,
    options?: FetchOptions
  ): Promise<FetchResponse<T>> => {
    return executeFetch<T, true>(request, options, true);
  }

  return customApiFetch;
}
