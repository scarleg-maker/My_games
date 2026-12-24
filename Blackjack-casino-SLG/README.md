# 🃏 Blackjack-casino-SLG — Blackjack multi-joueurs

Simulation de blackjack de casino, construite sur la meme base que
**Roulette-casino-SLG** : un ecran "Maitre du jeu" (le croupier / la table) et un
ecran par joueur (sur des appareils ou onglets separes, telephones compris).
Chaque groupe joue dans son propre **salon** : autant de parties separees que
l'on veut, en meme temps, sur le meme serveur.

## Installation

Il faut [Node.js](https://nodejs.org/) installe (version 18 ou plus).

```bash
cd Blackjack-casino-SLG
npm install
npm start
```

Le serveur demarre sur **http://localhost:7788** (page d'accueil : creer ou
rejoindre un salon). Le port **7788** (au lieu de 7777) permet de garder la
roulette et le blackjack lances en meme temps ; il se change avec la variable
`PORT`.

### Sous Windows

Double-cliquez sur `Lancer_Blackjack-SLG.bat` : il installe les dependances
(premier lancement), demarre le serveur et ouvre la page d'accueil. Gardez la
fenetre noire ouverte pendant la partie.

## Utilisation

1. Sur l'ordinateur du maitre du jeu, ouvrez **http://localhost:7788/** et
   cliquez sur **Creer un salon** : vous arrivez sur la table du maitre
   (`/K7QF`). En haut, le code du salon, le lien d'invitation et un **QR code**.
2. Indiquez le nombre de joueurs, leur nom et leur solde de depart (100 € par
   defaut ; "Charger solde" recupere le solde sauvegarde d'une partie
   precedente), puis **Demarrer la partie**.
3. Les joueurs rejoignent le salon : QR code, lien `/K7QF/rejoindre`, ou code
   tape sur la page d'accueil. Ils touchent leur siege pour ouvrir leur ecran.
   (Reseau local : tous les appareils sur le meme Wi-Fi, et le lien utilise
   l'adresse affichee dans le navigateur du maitre — ouvrez la page du maitre
   avec l'adresse IP de l'ordinateur plutot que `localhost` pour que les QR
   codes fonctionnent sur les telephones.)
4. **Chaque manche** :
   1. *Mises* — chaque joueur touche des jetons (1, 5, 10, 25, 50, 100 €) :
      ils s'additionnent. "Effacer" retire la mise, "Mise similaire" repose
      celle de la manche precedente. Mise maximale : 500 €. Le bouton
      **All-in** mise tout le solde, centimes compris (ex. 0,50 €) ; il n'est
      pas limite par le plafond de 500 €. Un joueur qui ne mise pas regarde
      la manche.
   2. Le maitre clique sur **Distribuer les cartes** (ou le mode automatique
      le fait tout seul).
   3. *Assurance* — si le croupier montre un As, chaque joueur peut s'assurer
      (la moitie de sa mise, payee 2 pour 1 si le croupier a Blackjack).
   4. *Jeu* — le maitre choisit l'**Ordre de jeu** (applique a la manche
      suivante) : **Tous ensemble** (defaut : tout le monde joue en meme temps,
      pas d'attente) ou **Chacun son tour** (ordre des sieges, comme dans un
      vrai casino ; les joueurs en attente voient combien passent avant eux).
      Chaque siege actif est entoure d'or, avec un minuteur : **Tirer**, **Rester**, **Doubler**, **Separer**.
      Raccourcis clavier : `H`, `S`, `D`, `P`.
   5. *Croupier* — il retourne sa carte cachee et tire jusqu'a 17 ; il reste
      sur tous les 17 (y compris 17 "souple").
   6. *Resultats* — gains affiches sur chaque siege et en grand sur l'ecran du
      joueur, puis nouvelle manche.

## Regles

| Situation | Gain (mise rendue en plus) |
|---|---|
| Main gagnante | 1 pour 1 |
| Blackjack (As + 10/figure en 2 cartes) | 3 pour 2 |
| Egalite | mise rendue |
| Assurance (croupier : Blackjack) | 2 pour 1 |
| Main depassant 21 | mise perdue |

- **Sabot** de 6 jeux (312 cartes), melange automatiquement quand 75 % des
  cartes sont passees ("Le sabot a ete melange" s'affiche). Le tirage utilise
  `crypto.randomInt`.
- **Croupier** : une carte visible, une cachee. Avec un As ou une carte valant
  10, il verifie son Blackjack **avant** que les joueurs jouent : s'il l'a, la
  manche s'arrete (les joueurs avec Blackjack sont a egalite).
- **Doubler** : sur toute main de 2 cartes (y compris apres une separation) ;
  mise doublee, une seule carte, puis la main s'arrete.
- **Separer** : deux cartes de meme valeur (10, valet, dame et roi sont
  equivalents), jusqu'a **4 mains**. Les **As separes** ne recoivent qu'une
  carte chacun, et un 21 apres separation compte comme un 21 ordinaire (pas un
  Blackjack).
- Une main a 21 s'arrete toute seule.
- **Delai de decision** (15, 20, 30 ou 45 s, reglable par le maitre) : si un
  joueur ne joue pas a temps, il reste. Un joueur deconnecte n'est attendu que
  quelques secondes.
- Pas de reddition ("surrender") ni de mises annexes.

## Mode automatique

Sur la table du maitre, cochez **"Mode automatique"** et choisissez 10, 20 ou
30 s : a chaque debut de manche, un compte a rebours (visible aussi sur les
ecrans joueurs) laisse le temps de miser, puis les cartes sont distribuees
toutes seules. Si personne n'a mise, le compte a rebours repart. Le maitre peut
toujours distribuer a la main avant la fin. Si plus personne n'est connecte, le
mode automatique se met en pause.

## Statistiques

Sur la table du maitre (et dans le panneau "📊 Statistiques" de chaque joueur),
sur les 200 dernieres manches :

- repartition des **scores finaux du croupier** (17, 18, 19, 20, 21, blackjack,
  saute) ;
- mains des joueurs gagnees / perdues / egalites, blackjacks ;
- etat du **sabot** (cartes restantes) ;
- bandeau des 25 derniers scores du croupier (maitre) et des 25 dernieres
  manches du joueur (joueur).

## Salons

Identique a la roulette : un salon = une partie complete et independante
(joueurs, sabot, manches, sauvegardes).

| Adresse | Page |
|---|---|
| `/` | Accueil : creer un salon, rejoindre avec un code, salons recents |
| `/K7QF` | Table du maitre du salon |
| `/K7QF/rejoindre` | Invitation (lien / QR code) : code pre-rempli, choix du siege |
| `/K7QF/joueur2` | Ecran du joueur 2 |

- **Code choisi** : "Choisir mon propre code" (3 a 10 lettres/chiffres) pour
  retrouver le meme salon et ses sauvegardes.
- **Sauvegardes par salon** dans `data/salons/<CODE>/` (`joueurs.txt` pour les
  soldes, `parties/` pour les parties completes).
- **Menage automatique** : un salon sans aucune page ouverte depuis 6 heures
  est supprime de la memoire (les sauvegardes restent sur le disque).

### Hebergement (Render...)

Lancement : `npm start` ; le port est lu dans `PORT`. Les parties vivent **en
memoire** : un redemarrage les efface. La page du maitre propose alors
"Recreer le salon avec le meme code", et les ecrans joueurs se reconnectent
seuls. Pour conserver les sauvegardes, utilisez un disque persistant et
definissez `DATA_DIR` (ex. `/var/data`).

## Sauvegardes et gestion des joueurs

Comme dans la roulette :

- **Sauvegarder & quitter** (joueur) : solde + 25 dernieres manches dans
  `joueurs.txt` ; le maitre les recharge avec **Charger solde**.
- **Sauvegarder la partie** (maitre) : tous les joueurs + historique du
  croupier ; **Charger** pour reprendre. Le sabot est remelange a la reprise.
- **Ajouter un joueur** en cours de partie (il joue des la manche suivante),
  **Recharger** un joueur a sec, **Renommer**, **Exclure**, **Quitter la
  partie** (joueur).
- Par securite, sauvegarder la partie, sauvegarder & quitter, exclure ou
  quitter sont **refuses pendant une manche** pour les joueurs qui y
  participent (leurs mises sont engagees) : on attend l'ecran de resultats.

## Structure du projet

```
server.js          serveur Express + Socket.io : salons, manches, sauvegardes
blackjack.js       regles pures (sabot, totaux, reglement, stats) — partagees avec le navigateur
public/
  accueil.html, master.html, joueur.html
  css/style.css    theme commun (identique a la roulette)
  css/table.css    cartes, sieges, jetons
  js/table.js      affichage de la table (maitre et joueur)
  js/master.js, joueur.js, salon.js
```

Variables d'environnement utiles : `PORT`, `DATA_DIR`, et pour les tests
`DEAL_STEP_MS`, `DEALER_STEP_MS`, `RESULTS_MS`, `INSURANCE_MS` (rythme du jeu).
