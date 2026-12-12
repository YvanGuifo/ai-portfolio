# EduTerm — Déploiement gratuit sur Oracle Cloud (ARM)

Ce guide détaille le déploiement d'EduTerm sur l'offre **Always Free** d'Oracle
Cloud Infrastructure (OCI). Cette offre fournit une VM ARM suffisante pour
30 étudiants simultanés, sans frais, sans limite de durée.

> **Résumé des ressources gratuites utilisées**
>
> | Ressource | Valeur |
> |---|---|
> | vCPU (Ampere A1) | 4 |
> | RAM | 24 Go |
> | Stockage bloc | 200 Go |
> | Trafic sortant | 10 To / mois |
> | Datacenter le plus proche | Paris (`eu-paris-1`) |
>
> Source : [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/),
> consulté le 12 décembre 2026.

Durée indicative : 45 à 60 minutes (première installation).

---

## 1. Créer un compte Oracle Cloud

1. Aller sur <https://signup.cloud.oracle.com/>.
2. Choisir le **Home Region** `France South (Paris)` — `eu-paris-1`.
   Le datacenter de Paris minimise la latence depuis la France et facilite la
   conformité RGPD (données hébergées en UE).
3. Remplir le formulaire. Une carte bancaire est demandée pour vérification
   mais **aucun prélèvement n'est effectué** tant que vous restez sur les
   ressources Always Free.
4. Attendre l'email de confirmation (quelques minutes).

> **Région et disponibilité.** La région choisie à l'inscription est
> définitive. Si `eu-paris-1` affiche « Out of capacity » à la création de
> la VM, réessayer à un autre horaire (tôt le matin ou le week-end) ou
> choisir `eu-marseille-1` à l'inscription. L'erreur « Out of capacity » est
> temporaire et documentée par Oracle :
> <https://docs.oracle.com/iaas/Content/Compute/References/troubleshooting-compute-instances.htm>.

---

## 2. Créer la VM Ampere A1

### 2.1 Via la console web

1. Ouvrir la [console OCI](https://cloud.oracle.com/).
2. Menu ☰ → **Compute** → **Instances** → **Create Instance**.
3. Paramètres :

   | Champ | Valeur |
   |---|---|
   | Name | `eduterm` |
   | Compartment | (par défaut) |
   | Placement / AD | AD-1 (ou le seul disponible) |
   | Image | **Canonical Ubuntu 24.04** (onglet Ubuntu, architecture **Aarch64**) |
   | Shape | **VM.Standard.A1.Flex** |
   | OCPU | **4** |
   | Memory | **24 GB** |
   | Boot volume | **200 GB** (cocher « Specify a custom boot volume size ») |

4. **Networking** : accepter le VCN et sous-réseau publics créés par défaut.
5. **Add SSH keys** : coller votre clé publique (`cat ~/.ssh/id_ed25519.pub`)
   ou laisser OCI en générer une (la télécharger immédiatement).
6. **Create**.

### 2.2 Via la CLI OCI (alternatif)

```bash
# Installer la CLI : https://docs.oracle.com/iaas/Content/API/SDKDocs/cliinstall.htm
# Identifier l'AD, le subnet et l'image Ubuntu ARM :
oci iam availability-domain list --query 'data[0].name' --raw-output
oci compute image list --compartment-id $C --shape VM.Standard.A1.Flex \
  --operating-system "Canonical Ubuntu" --operating-system-version "24.04" \
  --query 'data[0].id' --raw-output

oci compute instance launch \
  --compartment-id $C \
  --availability-domain $AD \
  --shape VM.Standard.A1.Flex \
  --shape-config '{"ocpus":4,"memoryInGBs":24}' \
  --image-id $IMAGE \
  --subnet-id $SUBNET \
  --boot-volume-size-in-gbs 200 \
  --ssh-authorized-keys-file ~/.ssh/id_ed25519.pub \
  --display-name eduterm
```

---

## 3. Ouvrir les ports (Security List)

Par défaut, seul le port 22 (SSH) est ouvert. Il faut ajouter les ports 80
(HTTP) et 443 (HTTPS) pour Caddy.

1. Console OCI → **Networking** → **Virtual Cloud Networks** → cliquer sur le
   VCN → **Security Lists** → **Default Security List**.
2. **Add Ingress Rules** :

   | Source CIDR | Protocol | Dest. Port | Description |
   |---|---|---|---|
   | `0.0.0.0/0` | TCP | 80 | HTTP (redirection HTTPS) |
   | `0.0.0.0/0` | TCP | 443 | HTTPS (EduTerm) |

3. **Firewall iptables sur la VM** — Ubuntu sur OCI utilise `iptables` en plus
   de la Security List. Ouvrir les mêmes ports :

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

---

## 4. Configurer le DNS

Créer un enregistrement DNS **A** pointant vers l'adresse IP publique de la VM.

```
tp.mon-ecole.fr.  300  IN  A  <IP_PUBLIQUE>
```

L'IP publique est affichée dans la console OCI, section « Instance Details ».
Elle est **stable** (ne change pas au redémarrage) tant que l'instance existe.

> **Alternative sans nom de domaine** : utiliser un service DNS dynamique
> gratuit (ex. DuckDNS, No-IP) pour les tests. Caddy obtient automatiquement
> un certificat Let's Encrypt pour tout domaine valide.

---

## 5. Installer Docker (ARM)

Docker fournit des paquets officiels pour `aarch64` (ARM 64 bits).

```bash
ssh ubuntu@<IP_PUBLIQUE>

# Mise à jour système
sudo apt-get update && sudo apt-get upgrade -y

# Installation Docker (méthode officielle)
# Source : https://docs.docker.com/engine/install/ubuntu/
curl -fsSL https://get.docker.com | sudo sh

# Ajouter l'utilisateur au groupe docker
sudo usermod -aG docker ubuntu
newgrp docker

# Vérifier
docker version
docker compose version
```

---

## 6. Déployer EduTerm

Les étapes sont identiques au [guide général](DEPLOYMENT.md), sections 2 à 4.
L'image Docker est compatible ARM nativement (base `ubuntu:24.04` multi-arch).

```bash
# Cloner le dépôt
git clone https://github.com/YvanGuifo/ai-portfolio.git
cd ai-portfolio/projects/08-eduterm/deploy

# Configurer
cp env.example .env
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
# Copier la clé affichée dans EDUTERM_SECRET_KEY

DOCKER_GID=$(getent group docker | cut -d: -f3)
echo "DOCKER_GID=$DOCKER_GID"
# Reporter cette valeur dans .env

nano .env
# Modifier :
#   EDUTERM_DOMAIN=tp.mon-ecole.fr    (votre domaine)
#   EDUTERM_SECRET_KEY=<clé générée>
#   DOCKER_GID=<GID affiché>
chmod 600 .env

# Construire et démarrer
docker compose --profile build build
docker compose up -d
docker compose ps    # eduterm=healthy, caddy=running

# Créer les comptes
docker compose exec eduterm eduterm create-admin admin --name "Administrateur"
docker compose exec eduterm eduterm create-teacher yguifo --name "Dr Yvan GUIFO"
```

Ouvrir `https://tp.mon-ecole.fr` dans un navigateur. Se connecter, créer une
classe, importer les étudiants.

---

## 7. Notes spécifiques à Oracle Cloud ARM

### 7.1 Performances attendues

Les 4 vCPU Ampere A1 et 24 Go de RAM sont largement suffisants pour
30 étudiants simultanés. D'après les tests de charge réalisés sur le
prototype (voir `tools/loadtest.py`), 30 conteneurs étudiants au repos
consomment environ 78 Mo de RAM au total. L'essentiel de la charge est lié
aux compilations et exécutions des étudiants.

| Scénario | RAM estimée | CPU estimée |
|---|---|---|
| 30 étudiants, navigation/commandes légères | ~ 2 Go | < 1 vCPU |
| 30 étudiants, compilation simultanée | ~ 8–12 Go | 2–3 vCPU |
| Serveur EduTerm + Caddy | ~ 200 Mo | < 0.2 vCPU |

### 7.2 Compatibilité ARM

- L'image de base `ubuntu:24.04` est multi-architecture (amd64 + arm64).
- Tous les paquets installés dans `student-image/Dockerfile` (gcc, python3,
  git, etc.) sont disponibles en ARM sur les dépôts Ubuntu officiels.
- Les images Docker personnalisées (TP par cours) doivent être construites
  **sur la VM ARM** pour produire des images `linux/arm64`.

### 7.3 Politique de récupération des instances inactives

Oracle peut réclamer les instances Always Free si elles restent **inactives**
(CPU < 10 % en moyenne) pendant plus de 7 jours consécutifs. EduTerm en
période de cours dépasse ce seuil naturellement.

**Pendant les vacances** (serveur inutilisé), deux options :

1. **Cron de maintien** : une tâche légère qui maintient un minimum d'activité.

   ```bash
   # Ajouter au crontab (crontab -e)
   */10 * * * * dd if=/dev/urandom bs=1M count=10 of=/dev/null 2>/dev/null
   ```

2. **Arrêter et redémarrer la VM** via la console OCI (une instance arrêtée
   n'est pas réclamée mais ne consomme pas de crédit non plus).

> **Référence** : [OCI — Idle Compute Instances](https://docs.oracle.com/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm#idle),
> consulté le 12 décembre 2026.

### 7.4 Sauvegardes

Le volume de boot de 200 Go autorise les sauvegardes locales. Pour une
sauvegarde externe, OCI propose 10 Go de stockage objet gratuit :

```bash
# Sauvegarde locale (voir guide général, section 8)
docker run --rm -v eduterm_eduterm-data:/d -v $PWD:/b ubuntu \
  tar czf /b/eduterm-$(date +%F).tgz -C /d .

# Optionnel : copier vers OCI Object Storage (gratuit, 10 Go)
oci os object put --bucket-name eduterm-backups \
  --file eduterm-$(date +%F).tgz --name eduterm-$(date +%F).tgz
```

---

## 8. Résumé des étapes

```
1. Créer un compte Oracle Cloud (région Paris)
2. Créer une VM Ampere A1 (4 vCPU, 24 Go, 200 Go, Ubuntu 24.04 ARM)
3. Ouvrir les ports 80 et 443 (Security List + iptables)
4. Configurer le DNS
5. Installer Docker
6. Cloner, configurer et démarrer EduTerm
7. Créer les comptes enseignants
```

---

## 9. Dépannage spécifique Oracle Cloud

| Symptôme | Cause | Action |
|---|---|---|
| « Out of host capacity » à la création | Capacité ARM temporairement épuisée dans la région | Réessayer à un autre horaire ; tôt le matin fonctionne souvent |
| Impossible d'accéder au site après déploiement | Ports non ouverts dans la Security List ou iptables | Vérifier les deux niveaux : Security List OCI **et** `sudo iptables -L -n` |
| `docker compose build` échoue | Timeout réseau | Réessayer ; la bande passante Oracle est de 480 Mbps en Always Free |
| Instance arrêtée sans action de votre part | Récupération Oracle (inactivité > 7 j) | Redémarrer depuis la console OCI et activer le cron de maintien (§ 7.3) |
| Performances dégradées avec 30+ étudiants | Quotas par conteneur trop élevés | Réduire `EDUTERM_CONTAINER_MEMORY_MB` à 256, `_CPUS` à 0.25 |

---

Pour le guide de déploiement général (applicable à tout serveur Linux), voir
[DEPLOYMENT.md](DEPLOYMENT.md).
