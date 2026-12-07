==========================================
  Jori' Quizz — Guide complet
==========================================

STRUCTURE
---------
jori-quizz/
├── serveur.js
├── lancer.bat
├── data/
│   ├── questions.json        ← E1 questions
│   ├── themes_e3.json        ← E3 thèmes et listes
│   ├── descriptions_e4.json  ← E4 descriptions
│   ├── questions_e6.json     ← E6 Jojo (9 listes x 10 questions)
│   ├── musiques/
│   │   ├── Facile/           ← MP3 E2 (F - titre.mp3 ou S - titre.mp3)
│   │   ├── Intermediaire/
│   │   └── Difficile/
│   └── diskcorde/            ← MP3 E5
│       ├── bouton1_1.mp3
│       ├── bouton1_2.mp3 ... bouton1_5.mp3
│       ├── bouton2_1.mp3 ... bouton2_5.mp3
│       └── bouton5_1.mp3 ... bouton5_5.mp3
└── public/
    ├── arbitre.html
    ├── affichage.html
    ├── equipe.html
    └── tireur.html

DÉMARRAGE
---------
Double-cliquer lancer.bat

URLS
----
  Arbitre   : http://localhost:20000/
  Affichage : http://[IP]:20000/affichage.html
  Équipe 1  : http://[IP]:20000/equipe1
  Équipe 2  : http://[IP]:20000/equipe2
  Équipe 3  : http://[IP]:20000/equipe3
  Tireur E3 : http://[IP]:20000/tireur

MP3 E2 (musiques/)
-------------------
  F - Nom du film.mp3    → type Film
  S - Nom de la série.mp3 → type Série

MP3 E5 (diskcorde/)
--------------------
  bouton1_1.mp3 à bouton1_5.mp3  → bouton 1
  bouton2_1.mp3 à bouton2_5.mp3  → bouton 2
  ...
  bouton5_1.mp3 à bouton5_5.mp3  → bouton 5
  Le nom affiché = nom du fichier sans "boutonX_" et sans ".mp3"

POINTS E5
---------
  1ère chanson trouvée : 5 pts
  2ème chanson trouvée : 5 pts
  3ème chanson trouvée : 3 pts
  4ème chanson trouvée : 3 pts
  5ème chanson trouvée : 1 pt

POINTS E6
---------
  Questions 1-2-3 : 1pt chacune
  Questions 4-5-6 : 3pts chacune
  Questions 7-8-9 : 5pts chacune
  Question 10     : 10pts
  (Mauvaise réponse = points acquis avant attribués)

PARE-FEU WINDOWS
-----------------
  cmd en administrateur :
  netsh advfirewall firewall add rule name="JoriQuizz" dir=in action=allow protocol=TCP localport=20000
==========================================
