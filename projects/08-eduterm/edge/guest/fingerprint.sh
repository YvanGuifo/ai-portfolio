#!/bin/sh
# Empreinte du dossier de l'étudiant : une ligne par fichier « mode sha256 chemin(base64) ».
# Lancé par la console d'administration, jamais par le terminal de l'étudiant.
cd /home/etudiant || exit 1
find . -mindepth 1 ! -name .bash_history ! -name .viminfo -print | sort | while IFS= read -r f; do
  p=$(printf %s "$f" | base64 -w0)
  if [ -L "$f" ]; then h=lien:$(readlink "$f" | sha256sum | cut -c1-64)
  elif [ -d "$f" ]; then h=dossier
  elif [ -f "$f" ]; then h=$(sha256sum <"$f" | cut -c1-64)
  else h=special; fi
  echo "$(stat -c %a "$f") $h $p"
done
