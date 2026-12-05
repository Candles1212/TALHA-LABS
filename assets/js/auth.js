(function () {
  'use strict';
  var SUPABASE_URL = 'https://krexofxtprmcqkdwlqxq.supabase.co';
  // Supabase publishable key: designed for browser use; access is protected by database RLS.
  var SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_zAkPfUsGfUQUK_1VmpW-FA_AJ4gmSpQ';
  var CALLBACK_URL = window.location.origin + '/auth/callback.html';
  var supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  var form = document.getElementById('auth-form');
  var statusBox = document.getElementById('auth-status');
  var submitButton = document.getElementById('submit-auth');
  var googleButton = document.getElementById('google-signin');
  var toggleButton = document.getElementById('toggle-signup');
  var forgotButton = document.getElementById('forgot-password');
  var fullName = document.getElementById('full-name');
  var nameLabel = document.getElementById('name-label');
  var password = document.getElementById('password');
  var isSignup = false;

  function showStatus(message, kind) {
    statusBox.textContent = message;
    statusBox.className = 'status show ' + (kind || 'success');
  }
  function setBusy(busy) {
    submitButton.disabled = busy;
    googleButton.disabled = busy;
    submitButton.textContent = busy ? 'Please wait…' : (isSignup ? 'Create patient account' : 'Sign in →');
  }
  function toggleSignup() {
    isSignup = !isSignup;
    nameLabel.classList.toggle('hidden', !isSignup);
    fullName.classList.toggle('hidden', !isSignup);
    fullName.required = isSignup;
    password.autocomplete = isSignup ? 'new-password' : 'current-password';
    document.getElementById('auth-title').textContent = isSignup ? 'Create your account' : 'Welcome back';
    document.getElementById('auth-intro').textContent = isSignup ? 'Register as a patient to access your reports securely.' : 'Sign in to access your Talha LABS account.';
    document.getElementById('forgot-row').classList.toggle('hidden', isSignup);
    document.getElementById('switch-mode').firstChild.textContent = isSignup ? 'Already registered? ' : 'New to Talha LABS? ';
    toggleButton.textContent = isSignup ? 'Sign in' : 'Create patient account';
    setBusy(false);
    statusBox.className = 'status';
  }
  toggleButton.addEventListener('click', toggleSignup);

  googleButton.addEventListener('click', async function () {
    setBusy(true);
    try {
      var result = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: CALLBACK_URL, queryParams: { prompt: 'select_account' } }
      });
      if (result.error) throw result.error;
    } catch (error) {
      showStatus(error.message || 'Google sign-in could not start. Please try again.', 'error');
      setBusy(false);
    }
  });

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    setBusy(true);
    var email = document.getElementById('email').value.trim();
    var pass = password.value;
    try {
      if (isSignup) {
        var signUp = await supabase.auth.signUp({
          email: email,
          password: pass,
          options: {
            emailRedirectTo: CALLBACK_URL,
            data: { full_name: fullName.value.trim(), account_type: 'patient' }
          }
        });
        if (signUp.error) throw signUp.error;
        showStatus(signUp.data.session ? 'Account created. Opening your patient portal…' : 'Registration received. Check your email to verify your account, then sign in.', 'success');
        if (signUp.data.session) window.location.assign(CALLBACK_URL);
        else setBusy(false);
      } else {
        var signIn = await supabase.auth.signInWithPassword({ email: email, password: pass });
        if (signIn.error) throw signIn.error;
        window.location.assign(CALLBACK_URL);
      }
    } catch (error) {
      showStatus(error.message || 'Authentication failed. Please check your details.', 'error');
      setBusy(false);
    }
  });

  forgotButton.addEventListener('click', async function () {
    var email = document.getElementById('email').value.trim();
    if (!email) {
      showStatus('Enter your email address first, then select Forgot password.', 'error');
      document.getElementById('email').focus();
      return;
    }
    forgotButton.disabled = true;
    try {
      var result = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + '/auth/reset-password.html'
      });
      if (result.error) throw result.error;
      showStatus('If an account exists for that email, a password-reset link will be sent.', 'success');
    } catch (error) {
      showStatus(error.message || 'Unable to request a reset link.', 'error');
    } finally {
      forgotButton.disabled = false;
    }
  });

  supabase.auth.getSession().then(function (result) {
    if (result.data && result.data.session) window.location.assign(CALLBACK_URL);
  });
})();