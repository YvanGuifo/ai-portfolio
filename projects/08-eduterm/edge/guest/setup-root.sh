#!/bin/sh
# Comptes et droits d'administration, préparés à la construction de l'image. Tout y est, mais rien n'est actif :
# aucun programme n'a les droits de root tant que /usr/sbin/eduterm-root n'a pas été lancé (séance libre seulement).
set -e

# Même invite et même suivi des commandes dans un shell root ou celui d'un compte créé par l'étudiant.
echo '. /etc/eduterm.sh' >/root/.bashrc
echo '. ~/.bashrc' >/root/.bash_profile
mkdir -p /etc/skel
cp /root/.bashrc /root/.bash_profile /etc/skel/
sed -i '/^root:/s|:/bin/sh$|:/bin/bash|' /etc/passwd
printf '/bin/bash\n/bin/dash\n' >>/etc/shells
echo '127.0.0.1 localhost tp' >/etc/hosts

addgroup -S sudo

# yescrypt, le choix d'Ubuntu, est trop lent dans une machine émulée.
sed -i 's/^ENCRYPT_METHOD.*/ENCRYPT_METHOD SHA512/' /etc/login.defs
mkdir -p /etc/pam.d
for service in su su-l sudo sudo-i passwd other; do
  {
    case $service in su*) echo 'auth sufficient pam_rootok.so' ;; esac
    echo 'auth required pam_unix.so nullok'
    echo 'account required pam_unix.so'
    echo 'password required pam_unix.so nullok sha512'
    echo 'session required pam_permit.so'
  } >/etc/pam.d/$service
done

# Demandé une fois par terminal, sans délai d'oubli : la relecture va plus vite que l'étudiant, et la question
# reposée au bout de 15 minutes n'y apparaîtrait pas au même moment.
cat >/etc/sudoers <<'FIN'
Defaults env_reset, !syslog, !use_pty, timestamp_timeout=-1, lecture=never
Defaults passprompt="Code de la classe : "
Defaults secure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
root ALL=(ALL:ALL) ALL
%sudo ALL=(ALL:ALL) ALL
etudiant ALL=(ALL:ALL) ALL
FIN
chmod 440 /etc/sudoers

cat >/usr/local/bin/sudo <<'FIN'
#!/bin/sh
echo "${0##*/} : désactivé pendant un TP noté. Appelle l'enseignant si une consigne le demande." >&2
exit 1
FIN
chmod 755 /usr/local/bin/sudo
cp /usr/local/bin/sudo /usr/local/bin/su

cat >/usr/sbin/eduterm-root <<'FIN'
#!/bin/sh
# $1 : code de la classe, mot de passe de root et d'etudiant.
printf 'root:%s\netudiant:%s\n' "$1" "$1" | busybox chpasswd -c sha512
rm -f /usr/local/bin/sudo /usr/local/bin/su
chmod 4755 /usr/bin/sudo /bin/su /usr/bin/passwd /usr/bin/gpasswd
FIN
chmod 700 /usr/sbin/eduterm-root

# Redémarrer figerait la machine, et chaque rechargement de la page rejouerait la commande.
for name in reboot poweroff halt; do
  rm -f /sbin/$name
  printf '#!/bin/sh\necho "%s : cette machine ne s'"'"'arrête pas. Pour repartir de zéro, demande à l'"'"'enseignant de la réinitialiser." >&2\nexit 1\n' $name >/sbin/$name
  chmod 755 /sbin/$name
done

# init relance le terminal et la console de mesure, même après « sudo kill -9 -1 ».
cat >/usr/libexec/eduterm/terminal <<'FIN'
#!/bin/sh
exec busybox su -l etudiant
FIN
cat >/usr/libexec/eduterm/console <<'FIN'
#!/bin/sh
stty -echo -onlcr
PS1= exec sh
FIN
chmod 700 /usr/libexec/eduterm/terminal /usr/libexec/eduterm/console
cat >/etc/inittab <<'FIN'
ttyS0::respawn:/usr/libexec/eduterm/terminal
ttyS1::respawn:/usr/libexec/eduterm/console
FIN
[ -z "$(find / -xdev -type f -perm /6000)" ] || { echo "programme déjà privilégié" >&2; exit 1; }
