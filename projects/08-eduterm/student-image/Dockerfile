# Image des postes étudiants EduTerm.
# Personnalisable par cours : dériver de cette image (FROM eduterm-student:latest) et ajouter
# les outils du TP, puis renseigner le nom de l'image à la création de la classe.
FROM ubuntu:24.04

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash-completion ca-certificates coreutils file findutils git grep gawk sed \
      less nano vim-tiny tree procps htop psmisc iproute2 iputils-ping \
      python3 python3-venv zip unzip xz-utils bzip2 jq tmux \
 && rm -rf /var/lib/apt/lists/*

# Ubuntu 24.04 fournit un utilisateur « ubuntu » (uid 1000) : on le remplace par « student ».
# HISTCONTROL=ignoreboth est retiré du .bashrc type pour que toutes les commandes soient vues.
COPY eduterm.sh /etc/eduterm.sh
COPY motd.sh /etc/profile.d/00-eduterm-motd.sh
RUN userdel -r ubuntu 2>/dev/null || true \
 && sed -i '/^HISTCONTROL=/d;/^HISTSIZE=/d;/^HISTFILESIZE=/d' /etc/skel/.bashrc \
 && printf '\n# Intégration EduTerm (historique des commandes)\n. /etc/eduterm.sh\n' >> /etc/skel/.bashrc \
 && useradd --create-home --uid 1000 --shell /bin/bash student \
 && chmod 0644 /etc/eduterm.sh /etc/profile.d/00-eduterm-motd.sh

ENV LANG=C.UTF-8
WORKDIR /home/student
CMD ["sleep", "infinity"]
