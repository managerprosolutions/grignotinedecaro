document.addEventListener("DOMContentLoaded", function () {

    const loginForm = document.getElementById("login-form");
    const emailInput = document.getElementById("email");
    const passwordInput = document.getElementById("password");
    const passwordToggle = document.getElementById("password-toggle");
    const passwordToggleIcon = document.getElementById("password-toggle-icon");
    const loginButton = document.getElementById("login-button");
    const alertMessage = document.getElementById("alert-message");
    const alertText = document.getElementById("alert-text");
    const alertIcon = document.getElementById("alert-icon");
    const forgotPasswordLink = document.getElementById("forgot-password-link");
    let connexionDemandee = false;

    passwordToggle.addEventListener("click", function () {
        const passwordIsHidden = passwordInput.type === "password";

        passwordInput.type = passwordIsHidden ? "text" : "password";

        passwordToggleIcon.className = passwordIsHidden
            ? "fa-regular fa-eye-slash"
            : "fa-regular fa-eye";

        passwordToggle.setAttribute(
            "aria-label",
            passwordIsHidden
                ? "Masquer le mot de passe"
                : "Afficher le mot de passe"
        );

        passwordToggle.setAttribute(
            "title",
            passwordIsHidden
                ? "Masquer le mot de passe"
                : "Afficher le mot de passe"
        );
    });

    emailInput.addEventListener("input", function () {
        emailInput.classList.remove("input-error");
        hideAlert();
    });

    passwordInput.addEventListener("input", function () {
        passwordInput.classList.remove("input-error");
        hideAlert();
    });

    loginForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        if (loginButton.disabled) return;
        connexionDemandee = true;

        const email = emailInput.value.trim();
        const motDePasse = passwordInput.value.trim();

        emailInput.classList.remove("input-error");
        passwordInput.classList.remove("input-error");
        hideAlert();

        let formIsValid = true;

        if (email === "") {
            emailInput.classList.add("input-error");
            formIsValid = false;
        }

        if (motDePasse === "") {
            passwordInput.classList.add("input-error");
            formIsValid = false;
        }

        if (!formIsValid) {
            showAlert(
                "Veuillez renseigner votre adresse e-mail et votre mot de passe.",
                "error"
            );
            return;
        }

        setLoadingState(true);

        try {
            await resoudreRevoquationEnAttenteVisibl();
            const sessionFamilyId = obtenirOuCreerFamilleSessionVisibl();
            const result = await apiPost("login", {
                email: email,
                motDePasse: motDePasse,
                _sessionFamilyId: sessionFamilyId
            });

            if (!result.success) {
                showAlert(
                    result.message || "Adresse e-mail ou mot de passe incorrect.",
                    "error"
                );
                return;
            }

            const user = profilSessionVisibl({
                ...result.user,
                sessionFamilyId: result.sessionFamilyId || result.user?.sessionFamilyId
            });
            if (!user) {
                showAlert("Le serveur n’a pas délivré une session sécurisée complète.", "error");
                return;
            }
            const verified = await verifierSessionVisibl(user);
            const destination = getFirstAuthorizedPageFromStoredUser(verified);
            if (!destination) {
                showAlert("Ce compte ne dispose d’aucun module accessible.", "error");
                return;
            }
            ouvrirSessionVisibl(verified);

            showAlert(
                result.message || "Connexion réussie.",
                "success"
            );

            /*
             * Redirection immédiate : aucune ouverture préalable
             * du dashboard ni flash des modules interdits.
             */
            window.location.replace(destination);

        } catch (error) {
            console.error("Erreur de connexion :", error);
            const message = localStorage.getItem("visibl_session_logout_pending") === "1"
                ? (error.message || "La révocation serveur est en attente. Vérifiez votre connexion puis réessayez.")
                : (error.message || "Impossible de joindre le serveur. Veuillez réessayer.");
            showAlert(message, "error");

        } finally {
            setLoadingState(false);
        }
    });

    const raisonSession = new URLSearchParams(location.search).get("session");
    if (raisonSession === "logout") {
        showAlert("Déconnexion confirmée.", "info");
        history.replaceState(null, "", "connexion.html");
    } else if (raisonSession === "revocation-pending") {
        showAlert("La session locale est fermée, mais la révocation serveur n’a pas été confirmée. Réessayez avant de vous reconnecter.", "error");
        history.replaceState(null, "", "connexion.html");
    } else if (raisonSession === "network") {
        showAlert("Session verrouillée faute de confirmation réseau. Vérifiez votre connexion puis réessayez.", "error");
        history.replaceState(null, "", "connexion.html");
    } else if (raisonSession === "expired") {
        showAlert("Votre session a expiré. Veuillez vous reconnecter.", "info");
        history.replaceState(null, "", "connexion.html");
    } else if (raisonSession === "locale") {
        showAlert("Déconnexion locale effectuée. La révocation serveur est en attente de confirmation.", "info");
        history.replaceState(null, "", "connexion.html");
    } else if (raisonSession === "change") {
        showAlert("La session a changé dans un autre onglet. Connectez-vous pour reprendre.", "info");
        history.replaceState(null, "", "connexion.html");
    } else {
        const candidate = lireSessionVisibl();
        if (candidate) {
            verifierSessionVisibl(candidate).then(verified => {
                if (connexionDemandee || !memeSessionVisibl(candidate, lireSessionVisibl())) return;
                const destination = getFirstAuthorizedPageFromStoredUser(verified);
                if (destination) location.replace(destination);
            }).catch(() => {});
        }
    }

    forgotPasswordLink.addEventListener("click", function (event) {
        event.preventDefault();

        showAlert(
            "La récupération du mot de passe sera ajoutée prochainement.",
            "success"
        );
    });

    function setLoadingState(isLoading) {
        loginButton.disabled = isLoading;
        loginButton.classList.toggle("loading", isLoading);
    }

    function showAlert(message, type) {
        alertText.textContent = message;
        alertMessage.className = "alert-message show " + type;

        alertIcon.className = type === "success"
            ? "fa-solid fa-circle-check"
            : "fa-solid fa-circle-exclamation";
    }

    function hideAlert() {
        alertMessage.className = "alert-message";
        alertText.textContent = "";
    }
});
