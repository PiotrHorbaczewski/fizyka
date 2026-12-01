(() => {
  const accountButton = document.getElementById("account-button");
  const dialog = document.getElementById("auth-dialog");
  const authForm = document.getElementById("auth-form");
  const emailInput = document.getElementById("auth-email");
  const passwordInput = document.getElementById("auth-password");
  const authStatus = document.getElementById("auth-status");
  const authTitle = document.getElementById("auth-title");
  const authDescription = document.getElementById("auth-description");
  const submitButton = document.getElementById("auth-submit");
  const switchButton = document.getElementById("auth-switch");
  const userView = document.getElementById("auth-user-view");
  const userEmail = document.getElementById("auth-user-email");
  const competitionStatus = document.getElementById("competition-status");
  const guestStorageKey = "bluepace-competitions-v1";
  let user = null;
  let serverAvailable = false;
  let mode = "login";
  let saveTimer = null;
  let pendingCompetitions = null;
  let saveQueue = Promise.resolve();

  window.bluepaceAuthUser = null;

  async function request(path, options) {
    let response;
    try {
      response = await fetch(path, {
        credentials: "same-origin",
        ...options,
        headers: {
          "Content-Type": "application/json",
          ...(options && options.headers)
        }
      });
    } catch (error) {
      throw new Error("Nie można połączyć się z serwerem. Uruchom aplikację plikiem start.bat.");
    }
    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new Error("Serwer zwrócił nieprawidłową odpowiedź.");
    }
    if (!response.ok) throw new Error(data.error || "Nie udało się wykonać tej operacji.");
    return data;
  }

  function setStatus(message, isError) {
    authStatus.textContent = message;
    authStatus.classList.toggle("error", Boolean(isError));
  }

  function setUser(nextUser) {
    user = nextUser;
    window.bluepaceAuthUser = user ? user.email : null;
    accountButton.textContent = user ? user.email : "Zaloguj się";
    userEmail.textContent = user ? user.email : "";
    authForm.hidden = Boolean(user);
    switchButton.hidden = Boolean(user);
    userView.hidden = !user;
    if (user) {
      authTitle.textContent = "Twoje konto";
      authDescription.textContent = "Twoje zawody są zapisane na tym koncie.";
    } else {
      updateMode();
    }
  }

  function updateMode() {
    const registering = mode === "register";
    authTitle.textContent = registering ? "Utwórz konto" : "Zaloguj się";
    authDescription.textContent = registering
      ? "Załóż lokalne konto, aby zachować historię swoich zawodów."
      : "Zapisuj zawody i swoją historię na tym komputerze.";
    submitButton.textContent = registering ? "Utwórz konto" : "Zaloguj się";
    switchButton.textContent = registering
      ? "Masz już konto? Zaloguj się"
      : "Nie masz jeszcze konta? Utwórz je";
    passwordInput.autocomplete = registering ? "new-password" : "current-password";
  }

  function openDialog() {
    setStatus(serverAvailable ? "" : "Uruchom aplikację plikiem start.bat.", !serverAvailable);
    if (dialog.open) return;
    dialog.showModal();
    if (!user) emailInput.focus();
  }

  function dispatchCompetitions(competitions) {
    window.dispatchEvent(new CustomEvent("bluepace:load-competitions", { detail: competitions }));
  }

  async function loadAccountCompetitions() {
    const result = await request("/api/competitions", { method: "GET" });
    if (!result.hasSaved) {
      const guestCompetitions = readGuestCompetitions();
      if (guestCompetitions.length) {
        await request("/api/competitions", {
          method: "PUT",
          body: JSON.stringify({ competitions: guestCompetitions })
        });
        dispatchCompetitions(guestCompetitions);
        competitionStatus.textContent = "Wcześniejsze zawody przeniesiono na Twoje konto.";
        return;
      }
    }
    dispatchCompetitions(result.competitions);
  }

  async function refreshSession() {
    try {
      const result = await request("/api/session", { method: "GET" });
      serverAvailable = true;
      setUser(result.user);
      if (user) await loadAccountCompetitions();
    } catch (error) {
      serverAvailable = false;
      setStatus(error.message, true);
    }
  }

  function persistCompetitions(competitions) {
    saveQueue = saveQueue.then(async () => {
      if (!user) return;
      try {
        await request("/api/competitions", {
          method: "PUT",
          body: JSON.stringify({ competitions })
        });
        competitionStatus.textContent = "";
      } catch (error) {
        competitionStatus.textContent = `Nie udało się zapisać zawodów na koncie: ${error.message}`;
      }
    });
    return saveQueue;
  }

  function scheduleCompetitionSave(competitions) {
    if (!user) return;
    pendingCompetitions = competitions;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      persistCompetitions(pendingCompetitions);
    }, 350);
  }

  function readGuestCompetitions() {
    try {
      const data = JSON.parse(localStorage.getItem(guestStorageKey) || "[]");
      return Array.isArray(data) ? data : [];
    } catch (error) {
      competitionStatus.textContent = "Nie udało się odczytać lokalnie zapisanych zawodów.";
      return [];
    }
  }

  accountButton.addEventListener("click", openDialog);
  document.getElementById("auth-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  switchButton.addEventListener("click", () => {
    mode = mode === "login" ? "register" : "login";
    setStatus("", false);
    updateMode();
  });

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!authForm.reportValidity()) return;
    const registering = mode === "register";
    submitButton.disabled = true;
    setStatus("", false);
    try {
      const result = await request(registering ? "/api/register" : "/api/login", {
        method: "POST",
        body: JSON.stringify({
          email: emailInput.value,
          password: passwordInput.value
        })
      });
      serverAvailable = true;
      setUser(result.user);
      authForm.reset();
      await loadAccountCompetitions();
      setStatus(registering ? "Konto utworzone. Zawody zapisują się na Twoim koncie." : "Zalogowano. Wczytano Twoje zapisane zawody.", false);
      dialog.close();
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      submitButton.disabled = false;
    }
  });

  document.getElementById("auth-logout").addEventListener("click", async () => {
    const logoutButton = document.getElementById("auth-logout");
    logoutButton.disabled = true;
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
      await persistCompetitions(pendingCompetitions);
    }
    await saveQueue;
    try {
      await request("/api/logout", { method: "POST", body: "{}" });
      setUser(null);
      mode = "login";
      updateMode();
      dispatchCompetitions(readGuestCompetitions());
      setStatus("", false);
      dialog.close();
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      logoutButton.disabled = false;
    }
  });

  window.addEventListener("bluepace:competitions-changed", (event) => {
    scheduleCompetitionSave(event.detail);
  });

  refreshSession();
})();
