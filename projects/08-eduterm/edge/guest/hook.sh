# EduTerm : signale chaque commande terminée par une séquence OSC privée (voir public/js/journal.js).
# Même format que student-image/eduterm.sh.
[ -n "${__EDUTERM_HOOKED:-}" ] && return 0
__EDUTERM_HOOKED=1
HISTCONTROL=
HISTSIZE=10000
__eduterm_hook() {
  local ec=$? n cmd
  read -r n cmd <<<"$(HISTTIMEFORMAT='' builtin history 1)"
  # Première invite d'un shell (« su », « exit ») : la dernière ligne vient d'un ancien historique, pas d'une commande.
  [ -n "${__EDUTERM_SEEN:-}" ] || n=0
  __EDUTERM_SEEN=1
  printf '\033]6973;%s;%s;%s;%s\007' "${n%\*}" "$ec" \
    "$(printf '%s' "$PWD" | base64 -w0)" "$(printf '%s' "$cmd" | base64 -w0)"
  return $ec
}
PROMPT_COMMAND=__eduterm_hook
PS1='\u@tp:\w\$ '
alias ls='ls --color=auto' ll='ls -l'
