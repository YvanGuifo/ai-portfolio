# 🚀 AI Portfolio — Formation AI Solutions Engineer & FDE

[![Training Progress](https://img.shields.io/badge/Sprint-1%2F3-blue)]()
[![Certification](https://img.shields.io/badge/AI--103-En%20cours-orange)]()
[![License](https://img.shields.io/badge/License-MIT-green)]()

> **Programme accéléré de 12 semaines** pour construire les compétences AI Solutions Engineer & Forward Deployed Engineer (FDE).
> Juin–Septembre 2026 · ~130h · ~170 €

---

## 👤 Auteur

**A. Yvan GUIFO FODJO**
PhD Informatique — Sorbonne Université / LIP6
Enseignant-Chercheur, EFREI Paris | Certifié SAFe® POPM AI-Empowered

- 🔗 [LinkedIn](https://www.linkedin.com/in/a-yvan-guifo-fodjo-35847a126/)
- 💻 [GitHub](https://github.com/YvanGuifo)

---

## 📋 Structure du programme

| Sprint | Semaines | Thème | Objectif |
|--------|----------|-------|----------|
| **Sprint 1** | 1–4 | Fondations | Stack GenAI + bases Cloud Azure |
| **Sprint 2** | 5–8 | Production & Certification | Niveau production + **Certification AI-103** |
| **Sprint 3** | 9–12 | Portfolio & Positionnement | Projet FDE end-to-end + visibilité |

---

## 📁 Organisation du repo

```
ai-portfolio/
├── notes/                          📝 Notes d'apprentissage par semaine
│   ├── sprint-1/                   Semaines 1-4 : Fondations
│   ├── sprint-2/                   Semaines 5-8 : Production & Certification
│   └── sprint-3/                   Semaines 9-12 : Portfolio & Positionnement
├── experiments/                    🧪 Prototypes rapides et tests de concepts
│   ├── prompt-engineering/
│   ├── langchain-basics/
│   ├── langgraph-agents/
│   ├── rag-techniques/
│   ├── security-llm/
│   ├── azure-openai/
│   ├── docker-deployments/
│   └── langsmith-observability/
├── projects/                       🏗️ Projets structurés (livrables)
│   ├── 01-mini-rag-pipeline/
│   ├── 02-docker-langchain-agent/
│   ├── 03-azure-rag-chat/
│   ├── 04-customer-support-agent/
│   ├── 05-multi-agent-research/
│   ├── 06-production-fastapi-langgraph/
│   ├── 07-enterprise-ai-assistant/  ⭐ Projet portfolio FDE
│   └── 08-eduterm/                  🐧 Terminaux Linux pour les TP, en ligne
├── certifications/                 🎓 Préparation certifications
├── resources/                      📚 Liens, cheatsheets, références
├── articles/                       ✍️ Brouillons d'articles LinkedIn
├── PROGRESS.md                     📊 Suivi de progression
├── JOURNAL.md                      📓 Journal d'apprentissage
└── RESOURCES.md                    🔗 Liens et ressources centralisés
```

---

## 🏗️ Projets livrables

| # | Projet | Semaine | Stack | Statut |
|---|--------|---------|-------|--------|
| 01 | Mini RAG Pipeline | S2 | LangChain, ChromaDB, Python | ⬜ |
| 02 | Docker LangChain Agent | S3 | Docker, LangChain, FastAPI | ⬜ |
| 03 | Azure RAG Chat | S4 | Azure AI Foundry, Azure OpenAI, AI Search | ⬜ |
| 04 | Customer Support Agent | S5 | RAG, Chroma, classification, escalade | ⬜ |
| 05 | Multi-Agent Research | S6 | LangGraph, agents parallèles, convergence | ⬜ |
| 06 | Production FastAPI + LangGraph | S6 | FastAPI, Docker, LangSmith, sécurité | ⬜ |
| 07 | **Enterprise AI Assistant** ⭐ | S9-10 | Full stack FDE end-to-end | ⬜ |
| 08 | [**EduTerm**](projects/08-eduterm/README.md) 🐧 | Hors programme | Cloudflare Workers, Durable Objects, WebAssembly (v86), FastAPI, Docker | ✅ En ligne |

### 🐧 EduTerm

[![EduTerm : toute une classe sous Linux, dans le navigateur](projects/08-eduterm/edge/docs/accueil.jpg)](projects/08-eduterm/README.md)

Chaque étudiant a un terminal Linux dans son navigateur, sans rien installer. L'enseignant voit tous les écrans en direct,
prend la main, lance un TP noté chronométré et le relit touche par touche. [Découvrir le projet](projects/08-eduterm/README.md) · [Toutes les fonctionnalités](projects/08-eduterm/docs/FONCTIONNALITES.md).

---

## 🎓 Certifications visées

| Certification | Cible | Statut |
|---------------|-------|--------|
| Microsoft AI-103 : Azure AI Apps & Agents Developer Associate | Semaine 8 | ⬜ |
| Google Professional Machine Learning Engineer | Mois 4-6 | ⬜ |

---

## 🚀 Démarrage rapide

```bash
git clone https://github.com/YvanGuifo/ai-portfolio.git
cd ai-portfolio
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env  # Remplir les clés API
jupyter lab
```

---

## 📊 Progression

Voir [PROGRESS.md](PROGRESS.md) pour le suivi détaillé.

## 📝 Licence

MIT — voir [LICENSE](LICENSE).
