# EduTerm — intégration shell (sourcé à la fin de ~/.bashrc).
#
# Avant chaque invite, émet une séquence OSC privée que le serveur extrait du flux pour
# alimenter l'historique des commandes du tableau de bord enseignant :
#   ESC ] 6973 ; <n° historique> ; <code retour> ; <base64(cwd)> ; <base64(commande)> BEL
# Les terminaux ignorent les OSC inconnues ; le serveur les retire de toute façon du flux.

[ -n "$BASH_VERSION" ] || return 0
case $- in *i*) ;; *) return 0 ;; esac
[ -n "${__EDUTERM_HOOKED:-}" ] && return 0
__EDUTERM_HOOKED=1

HISTCONTROL=          # toutes les commandes sont historisées (y compris les doublons)
HISTSIZE=10000
HISTFILESIZE=20000
shopt -s histappend

__eduterm_hook() {
  local ec=$? n cmd
  read -r n cmd <<<"$(HISTTIMEFORMAT='' builtin history 1)"
  n=${n%\*}
  printf '\033]6973;%s;%s;%s;%s\007' "${n:-0}" "$ec" \
    "$(printf '%s' "$PWD" | base64 -w0)" "$(printf '%s' "$cmd" | base64 -w0)"
  builtin history -a
  return $ec
}
PROMPT_COMMAND="__eduterm_hook${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
