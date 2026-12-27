# EduTerm — Déploiement gratuit sur Oracle Cloud (ARM)

Ce guide détaille le déploiement d'EduTerm sur l'offre **Always Free** d'Oracle
Cloud Infrastructure (OCI). Cette offre fournit une VM ARM suffisante pour
30 étudiants simultanés et des commandes légères, sans frais. Oracle peut toutefois
reprendre une instance jugée inactive (§ 7.3).

> **Résumé des ressources gratuites utilisées**
>
> | Ressource | Valeur |
> |---|---|
> | OCPU (Ampere A1) | 2 |
> | RAM | 12 Go |
> | Stockage bloc | 200 Go |
> | Trafic sortant | 10 To / mois |
> | Datacenter le plus proche | Paris (`eu-paris-1`) |
>
> Source : [Oracle, Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm),
> consulté le 27 décembre 2026.

Durée indicative : 45 à 60 minutes (première installation).

---

## 1. Créer un compte Oracle Cloud

1. Aller sur <https://signup.cloud.oracle.com/>.
2. Choisir le **Home Region** Paris (`eu-paris-1`).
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
   | OCPU | **2** |
   | Memory | **12 GB** |
   | Boot volume | par défaut |

4. **Networking** : « Create new virtual cloud network », « Create new **public** subnet », et cocher
   l'adresse IPv4 publique.
5. **Add SSH keys** : « Generate a key pair », puis télécharger la clé **privée** (proposée une seule
   fois).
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
  --shape-config '{"ocpus":2,"memoryInGBs":12}' \
  --image-id $IMAGE \
  --subnet-id $SUBNET \
  --boot-volume-size-in-gbs 200 \
  --ssh-authorized-keys-file ~/.ssh/id_ed25519.pub \
  --display-name eduterm
```

---

## 3. Ouvrir les ports

Oracle bloque par défaut les ports du site web. Dans la console : page de l'instance → lien du
**sous-réseau** → **Security List** par défaut → **Add Ingress Rules**, puis deux règles :

| Source CIDR | Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | 80 |
| `0.0.0.0/0` | TCP | 443 |

Aucune règle `iptables` n'est à ajouter sur la VM : Docker redirige les ports qu'il publie avant la
chaîne `INPUT` (vérifié avec une chaîne `INPUT` bloquée).

---

## 4. Réserver l'adresse DuckDNS

1. Ouvrir <https://www.duckdns.org> et se connecter avec l'un des comptes proposés.
2. Créer un sous-domaine, par exemple `mon-ecole-tp`.
3. Dans **current ip**, coller l'adresse IP publique de la VM, puis **update ip**.

Le site aura l'adresse `https://mon-ecole-tp.duckdns.org`. Avec un nom de domaine à soi, créer
plutôt un enregistrement DNS **A** vers la même adresse IP.

---

## 5. Installer EduTerm

Depuis le Terminal de son ordinateur, avec la clé privée téléchargée au § 2 :

```bash
chmod 600 ~/Downloads/ssh-key-*.key
ssh -i ~/Downloads/ssh-key-*.key ubuntu@<IP_PUBLIQUE>
```

Puis, sur la VM :

```bash
curl -fsSLO https://raw.githubusercontent.com/YvanGuifo/ai-portfolio/main/projects/08-eduterm/deploy/deploy-server.sh
bash deploy-server.sh mon-ecole-tp.duckdns.org
```

Le script vérifie l'adresse, installe Docker, génère la clé secrète, construit et démarre EduTerm,
demande le mot de passe administrateur, puis attend le certificat HTTPS. Il est relançable : c'est
aussi la commande de **mise à jour**.

---

## 6. Créer les comptes enseignants

Se connecter avec le compte `admin`, puis bouton « Enseignants ». Avant le premier cours, mesurer ce
que la VM supporte (depuis `~/ai-portfolio/projects/08-eduterm/deploy`) :

```bash
sudo docker compose exec eduterm eduterm load-test --max 45
```

---

## 7. Notes spécifiques à Oracle Cloud ARM

### 7.1 Performances attendues

Les 2 OCPU et 12 Go de RAM n'ont pas été testés avec EduTerm : lancer
`eduterm load-test` sur la VM avant le premier cours. D'après les tests de charge réalisés sur le
prototype (voir `eduterm load-test`), 30 conteneurs étudiants au repos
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

Oracle peut reprendre une instance Always Free qu'il juge **inactive** : sur 7 jours, 95e centile
du processeur, réseau **et** mémoire (forme A1) tous sous 20 %. Un serveur EduTerm utilisé quelques
heures par semaine risque d'être dans ce cas. Garder donc une sauvegarde hors de la VM (§ 7.4) et
prévoir un autre hébergement pour un usage durable.

> **Référence** : [OCI — Idle Compute Instances](https://docs.oracle.com/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm#idle),
> consulté le 27 décembre 2026.

### 7.4 Sauvegardes

À lancer hors séance **depuis son ordinateur**, pour que la copie survive à la perte de la VM :

```bash
ssh -i ~/Downloads/ssh-key-*.key ubuntu@<IP_PUBLIQUE> \
  "sudo docker run --rm -v eduterm_eduterm-data:/d ubuntu:24.04 tar czf - -C /d ." > eduterm-$(date +%F).tgz
```

La copie contient les comptes, les classes, l'historique et les enregistrements, donc des données
personnelles : la conserver en lieu sûr. Elle ne contient pas les dossiers personnels des étudiants
(volumes `eduterm-ws-…-home`).

---

## 8. Dépannage spécifique Oracle Cloud

| Symptôme | Cause | Action |
|---|---|---|
| « Out of host capacity » à la création | Capacité ARM temporairement épuisée dans la région | Attendre et réessayer, avec 2 OCPU et 12 Go au plus |
| Impossible d'accéder au site après déploiement | Ports 80 et 443 non ouverts dans la Security List | Refaire le § 3, puis relancer le script |
| `docker compose build` échoue | Timeout réseau | Relancer le script |
| Instance arrêtée sans action de votre part | Récupération Oracle (inactivité > 7 j) | Redémarrer depuis la console OCI, ou recréer la VM depuis la sauvegarde (§ 7.3 et 7.4) |
| Performances dégradées avec 30+ étudiants | Quotas par conteneur trop élevés | Réduire `EDUTERM_CONTAINER_MEMORY_MB` à 256, `_CPUS` à 0.25 |

---

Pour le guide de déploiement général (applicable à tout serveur Linux), voir
[DEPLOYMENT.md](DEPLOYMENT.md).
