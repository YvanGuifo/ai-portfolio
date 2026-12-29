#!/bin/sh
# EduTerm : « man » en français, avec un repli utile quand une commande n'a pas de page.
real=/usr/libexec/eduterm/mman
export MANPATH=/usr/share/man
export LESS='-R -PsManuel - q pour quitter, espace pour avancer$'
[ $# -gt 0 ] || { echo "Quelle page veux-tu ? Exemple : man ls" >&2; exit 1; }
case $1 in -*) exec $real -K utf-8 "$@" ;; esac
pages=$($real -w "$@" 2>/dev/null)
[ -z "$pages" ] || exec $real -K utf-8 -l $pages
for nom; do :; done
if bash -c 'enable -a' | grep -qxF "enable $nom"; then
  aide=$(bash -c 'help -- "$1"' _ "$nom" 2>&1)
elif busybox --list | grep -qxF -- "$nom"; then
  aide=$(busybox "$nom" --help 2>&1)
else
  echo "Pas de page de manuel pour $nom. Essaie : $nom --help" >&2
  exit 16
fi
printf 'Pas de page de manuel pour « %s ». Voici son aide intégrée :\n\n%s\n' "$nom" "$aide" | less
