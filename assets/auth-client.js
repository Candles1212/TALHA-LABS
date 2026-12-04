/* TALHA LABS sign-in client: replaces the old third-party auth SDK for the dashboard pages.
   Sessions live in a secure httpOnly cookie managed by /api/auth, so no token is kept in JavaScript. */
(function () {
  const listeners = new Set();
  async function call(action, body) {
    const post = body !== undefined;
    try {
      const r = await fetch('/api/auth' + (post ? '' : '?action=' + action), {
        method: post ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: post ? { 'Content-Type': 'application/json' } : undefined,
        body: post ? JSON.stringify(Object.assign({ action }, body)) : undefined
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return { error: Object.assign(new Error(d.error || 'Request failed'), { status: r.status }) };
      return { data: d };
    } catch (e) {
      return { error: new Error('Network error. Check your connection and try again.') };
    }
  }
  const sessionOf = u => (u ? { access_token: 'cookie-session', token_type: 'cookie', user: u } : null);
  function emit(event, session) {
    listeners.forEach(fn => { try { fn(event, session); } catch (e) { console.error(e); } });
  }
  const auth = {
    async getSession() {
      const { data, error } = await call('me');
      if (error) return { data: { session: null }, error };
      return { data: { session: sessionOf(data.user) }, error: null };
    },
    async getUser() {
      const { data, error } = await call('me');
      if (error) return { data: { user: null }, error };
      return { data: { user: data.user || null }, error: data.user ? null : new Error('Auth session missing!') };
    },
    async signInWithPassword({ email, password }) {
      const { data, error } = await call('login', { email, password });
      if (error) return { data: { user: null, session: null }, error };
      const session = sessionOf(data.user);
      emit('SIGNED_IN', session);
      return { data: { user: data.user, session }, error: null };
    },
    async signUp({ email, password }) {
      const { error } = await call('register', { email, password });
      return { data: { user: null, session: null }, error: error || null };
    },
    async signOut() {
      await call('logout', {});
      emit('SIGNED_OUT', null);
      return { error: null };
    },
    async resetPasswordForEmail(email) {
      const { error } = await call('forgot', { email });
      return { data: {}, error: error || null };
    },
    async updateUser() {
      return { data: null, error: new Error('Use the password reset link sent to your email.') };
    },
    onAuthStateChange(callback) {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } };
    }
  };
  window.supabase = { createClient() { return { auth }; } };
})();
