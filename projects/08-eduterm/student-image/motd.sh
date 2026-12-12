# Message d'accueil (information des étudiants, cf. RGPD art. 13).
case $- in *i*) ;; *) return 0 ;; esac
printf '\033[1;36m%s\033[0m\n' "Bienvenue sur EduTerm."
printf '%s\n' "• Votre dossier ~ est conservé entre les séances ; le reste du système est en lecture seule."
printf '%s\n' "• Pour le suivi pédagogique, vos commandes et l'affichage de ce terminal sont enregistrés"
printf '%s\n\n' "  et peuvent être observés par votre enseignant (un bandeau vous le signale)."
