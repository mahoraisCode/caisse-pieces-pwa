# Caisse Pièces — prototype PWA

Aide à compter l'argent à rendre à la caisse. Exemple : article 3 €, billet 5 €, à rendre 2 €. Pose 4 × 50 centimes devant la caméra, l'app affiche la somme posée et dit si c'est exact.

## v11.1 — 5 c / 20 c et gros billets (27 déc. 2026)

Les 5 c étaient lues 20 c sous une lampe jaune. La couleur de chaque pièce est
maintenant comparée à l'anneau doré de la 1 € repère, sous la même lumière.
Sur photos réelles jaunies par calcul : 5 c lues 20 c, 4 sur 19 avant, 0 après.
Billets de 200 et 500 € ajoutés.

## v11 — écran de caisse (27 déc. 2026)

Tout tient sur un écran, sans défilement. Deux modes : **Caméra** et **Manuel**.

- Bandeau : posé à gauche, à rendre à droite, écart au milieu. **Orange −** il
  manque, **vert ✓** exact (son + vibration), **rouge +** trop. **Vert pâle ✓ ?** :
  somme juste, mais une lecture n'est pas sûre (pas de son).
- **Saisir** ouvre le clavier : somme directe (2 5 0 = 2,50 €) ou calcul à partir
  du prix et du billet reçu. **Valider** passe au client suivant et rouvre le
  clavier ; si la somme n'est pas exacte, un second appui est demandé.
- Caméra : comptage en continu par défaut ; seul ce qui est visible dans le cadre
  est compté. Toucher une pièce fige l'image pour corriger. « + Billet » ajoute
  les billets, que la caméra ne lit pas.
- « Compter la 1 € repère » ne concerne que la pièce repère ; les autres 1 €
  sont toujours comptées.
- Manuel : appui = ajouter, appui long = retirer. Total séparé de la caméra.
- L'analyse tourne dans `worker.js` pour garder les boutons réactifs.

## v10 — la 1 € sert de règle (27 déc. 2026)

**Utilisation** : poser les pièces du rendu à plat et séparées, avec une **1 €
témoin** à côté, téléphone bien au-dessus, puis « Compter les pièces ». Plus de
calibrage, le téléphone peut bouger. Le témoin (cercle bleu) n'est pas compté,
sauf si la case « Compter aussi la 1 € témoin » est cochée.

**Principe** (`detection.js`, réécrit) : la 1 € se reconnaît à ses deux couleurs,
son diamètre officiel (23,25 mm, source BCE) donne l'échelle de chaque image, et
les autres pièces sont mesurées en millimètres. La couleur sépare cuivre, doré et
bicolore. Le capteur d'inclinaison corrige la perspective à la caméra. Trois
images au plus sont comparées. Sans 1 € : « ? », jamais de valeur inventée.
Pièce pas sûre ou trop loin : orange, jamais de verdict vert.

**Mesures** sur les 150 photos réelles `janstaffa/euro-coins-dataset` (Kaggle,
Apache 2.0), dont 44 avec une 1 € et d'autres pièces :

| 44 photos avec 1 € | v9.2 | v10 |
|---|---|---|
| Toutes les pièces justes | 5 | 27 |
| Pièces bien lues (sur 141) | 66 | 114 |
| Pièces fausses annoncées sûres | 22 | 1 |

Les réglages ont été choisis sur une partie de ces photos : ce n'est pas une
mesure totalement indépendante. Pas encore testé sur la caisse réelle.
**Limites** : pièces qui se chevauchent, photo très penchée, flou, reflets forts.

Le calibrage et le mode modèle (v3 à v9.2, ci-dessous) ne sont plus utilisés ;
`model.js` et `model/` restent dans le dépôt mais ne sont plus chargés.

## v9.2 — calibrage net à 20–25 cm (capture Mou 15h52, 22 déc. 2026)

Capture : pièce seule dans le cercle guide, mais cercle trop grand —
à distance nette la pièce paraît petite dedans, et rapprocher encore
l’appareil rend l’image floue. Bouton Capturer hors écran, texte sur la pièce.

Corrections : cercle guide réduit de 62 % à **38 %** du cadre, texte
déplacé en haut hors de la pièce (« nette à 20–25 cm, pas besoin de
remplir le cercle »), seuil calibration abaissé de 16 % à **10,5 %** du
petit côté, **zoom numérique du centre (×1,4)** pour l’analyse de
calibrage (coordonnées et empreinte ramenées à l’image d’origine),
**chercheur guidé** de secours si la segmentation ne voit pas la pièce
pâle (scan du petit cercle, contraste du bord réel, seuil qui refuse le
bois sans pièce), bouton **Capturer sticky juste sous la caméra**, parcours guidé qui
reste sur la caméra, focus/exposition continus demandés à l’ouverture
et relance du point au toucher de la vidéo si le téléphone l’accepte.
Conseil affiché : objectif principal arrière, 20–25 cm, net d’abord,
ne pas rapprocher si ça devient flou. Badge **v9.2**.

## v9.1 — calibrage demandé dès l’arrivée (demande Mou, 22 déc. 2026)

Dès l’ouverture, si le calibrage est incomplet (< 8/8), un écran
« 🎯 Calibrage avant de commencer » s’affiche avant l’utilisation :
progression x/8, les 8 valeurs (✓ fait / à faire, prochaine surlignée),
bouton « Commencer / Reprendre le calibrage » qui ouvre la caméra,
sélectionne la prochaine pièce manquante et guide capture après capture
(avance automatique à la pièce suivante, message 8/8 à la fin).

« Passer pour l’instant » demande une confirmation explicite avec
avertissement (sans calibrage, valeurs devinées, 10/20/50 c confondues
possibles, vérifier avant de donner). Après avoir passé : bandeau
permanent « ⚠️ Calibrage incomplet x/8 » avec bouton « Reprendre le
calibrage », et la demande revient à la prochaine ouverture tant que
ce n’est pas 8/8 — jamais bloqué définitivement. Calibration complète
8/8 reconnue : aucun écran, usage direct. Effacer la calibration
réaffiche la demande. Badge **v9.1**.

## v9 — bimétallique 1 €, pièce au bord (capture Mou 15h16, 22 déc. 2026)

Capture : 1 € bimétallique lue 50 c, trois 50 c lues 50 c, pièce coupée
en haut du cadre non détectée, cercles assez alignés. On avance, autres
pièces encore mal reconnues.

Cause 1 € -> 50 c : famille jugée sur la couleur moyenne des pixels du
masque ; le masque métal ne garde que l'anneau doré, moyenne dorée donc
famille gold. v9 échantillonne le disque géométrique entier, centre vs
anneau : centre argenté désaturé + anneau doré = 1 € de Mou, inverse
(centre doré, anneau argenté) penche 2 €, taille relative aux autres
pièces en départage, confiance basse si signaux contraires. Gardes :
une calibration partielle (50 c seules) ne peut plus écraser une
bimétallique en 50 c ; en mode modèle, le classique vérifie le centre
argenté et corrige une étiquette modèle 50 c au même endroit.

Pièce coupée au bord : segment de cercle touchant le cadre = signalée
« ⚠ bord », cercle orange pointillé, NON comptée dans la somme, verdict
demande de la remettre entièrement dans le cadre. Pièces recouvertes :
diamètre mesuré traité en borne inférieure dans les tailles relatives.

Preuves : tests synthétiques v9 verts (1 € + 3x50 c = 250 c, 2 € inverse
seule, calibration 50 c seule + 1 € pas écrasée, pièce coupée haut =
partielle non comptée) ; régression zone caméra capture 15h16 : 1 €
lue 100, 50 c lues 50 c, la 50 c du haut recouverte peut encore passer
20 c en taille seule (confiance basse ⚠️, calibration/modèle/toucher).
Badge **v9**, en ligne : https://mahoraiscode.github.io/caisse-pieces-pwa/

## v7 — sombre/flou, masque métal, fusion de méthodes (capture Mou 14h01, 22 déc. 2026)

Capture Android 14h01 (caméra 2, image sombre/floue) : 50+20+20c, app
affichait 2 cercles décalés à droite étiquetés 50+50c, 20c bas-gauche
manquée. Diagnostic sur les pixels réels : sous cette caméra le bois est
**gris désaturé** (r−b ≤ 9) et les pièces dorées même sombres sont
**saturées** (r−b 47–63) ; l'ombre mange le côté gauche des pièces, donc
les masques luminosité ne gardaient que la partie claire : bbox tronquée,
cercle décalé, diamètre sous-estimé, 20c lue 50c, pièce sombre perdue.

v7 :
1. **Masques métal doré/cuivre** (teinte saturée) en plus des masques
   luminosité/fond.
2. **Fusion des méthodes complémentaires** : candidats regroupés par
   centre, plus grand diamètre gardé (le moins tronqué), famille/empreinte
   du candidat métal. Le métal voit la 20c sombre, clair-sur-foncé voit la
   50c entière : ensemble, les 3 pièces.
3. **Recentrage du cercle** sur le vrai bord (contraste de bord +
   saturation intérieure), avec garde-fou : ne bouge que si gain net.
4. **Valeurs relatives durcies** : résidu doublé, a priori de fréquence
   quasi supprimé dès 2 pièces, confiance = marge sur la 2e affectation.
   Pièce douteuse = cercle orange, étiquette « 50 c ? », verdict
   « vérifie avant de donner » même si la somme tombe juste.
5. **Overlay durci** : mesure du canvas lui-même, `ResizeObserver` sur la
   scène, événement `resize` vidéo (changement de résolution Android),
   orientation. Badge **v7**.

Régression sur la zone caméra de la capture (3 découpes) : **3 pièces,
somme 90c exacte** à chaque fois (l'affectation 50/20 peut permuter avec
la perspective, confiance basse affichée). Tests synthétiques verts, dont
nouveau cas sombre 50+20+20c sur bois gris.

**Vérifier sur le téléphone** : fermer/rouvrir, badge vert **v7**, retester
50+20+20c : attendu 3 cercles sur les pièces, somme 0,90 € (⚠️ possible
si flou/sombre : séparer les pièces, plus de lumière, calibrer).

## v6 — cache, overlay portrait, pièces collées (capture Mou 13h48, 22 déc. 2026)

Capture Android 13h48 : 50+20+10c grandes collées sur bois, app affichait
des faux positifs 1 € minuscules dans les bandes noires, vraies pièces non
cerclées, page débordant à droite. Trois causes :

1. **Ancien cache servi en silence** : service worker cache-first, aucune
   version visible dans l'UI. Les cercles minuscules (diamètre ~15 px)
   violaient le plancher v5 (7,2 % du cadre) : c'était une vieille version.
   v6 : badge **v6** visible en haut et en bas, SW **network-first**
   (réseau d'abord, cache en secours hors ligne), `updateViaCache:'none'`,
   rechargement unique à la prise de contrôle, contrôle `version.json`
   avec bandeau « Mettre à jour », assets en `?v=6`, réglages migrés
   (sensibilité/taille min réinitialisées, calibration conservée).
2. **Overlay décalé** : vidéo portrait 1440x1920 dans scène 4/3 =
   bandes noires, cercles dessinés sur toute la largeur. v6 : scène au
   format réel de la vidéo/photo (portrait = scène portrait, plus de
   bandes), coordonnées via `containRect` (zone affichée), clic inversé
   dans la même zone, étiquettes clampées.
3. **Pièces collées fusionnées** : 20+10c formaient une forme large
   rejetée. v6 : coupe aux cols du profil colonnes/lignes, récursif ;
   a priori d'échelle affaibli dès 2 pièces (les ratios priment).
   Régression sur la zone caméra de la capture : **50+20+10 = 80c exact**
   (diamètres 142/131/116 px). Défense en profondeur : filtre minuscules
   aussi côté app, même avec un vieux `detection.js` en cache.

**Vérifier la version sur le téléphone** : fermer complètement l'app
(ou l'onglet), rouvrir le lien, le badge vert **v6** doit apparaître à
côté du titre. Si ce n'est pas v6, tirer pour recharger / vider le cache
du site. Ensuite retester 50+20+10c collées : attendu 3 cercles, 80c.

## v5 — testée sur photos réelles (22 déc. 2026)

En ligne : https://mahoraiscode.github.io/caisse-pieces-pwa/

Testée sur 3 photos réelles de Mou (bois veiné foncé, pièces petites dans le cadre, sans calibration) :

- 50 + 20 + 10 c alignées qui se touchent → **80 c exact** (v4 disait 150 c).
- 3 × 50 c séparées → **150 c exact**.
- 20 c seule → comptée 50 c : une pièce dorée seule, sans calibration, est une devinette (confiance basse affichée). **Calibre-la** et elle sera reconnue.

Corrections v5 : diamètre = grand axe (la perspective écrase la hauteur), valeurs par **tailles relatives** dans la scène quand l'échelle absolue est inconnue, correction perspective selon la position dans le cadre, plancher de taille abaissé, mode d'emploi intégré à l'app.

### Comment utiliser

1. Rapproche le téléphone (~20-25 cm) : pièces **grandes dans le cadre**, séparées, à plat, sans se toucher. Fond uni si possible, bois veiné toléré si pièces grandes.
2. Première fois : **calibre** tes pièces (50/20/10 c, 1/2 € au minimum), une seule à la fois, grande au centre, même fond et même distance qu'à la caisse.
3. Chaque client : prix + billet, pose les pièces du rendu, **Compter les pièces**. Vert = exact.
4. Valeur fausse : touche le cercle pour corriger. Puis **Client suivant**.

## Lancer

La caméra exige **HTTPS ou localhost**.

```bash
cd caisse-pieces-pwa
python3 -m http.server 8766
# ouvrir http://localhost:8766 sur l'ordinateur
```

Sur téléphone : héberger le dossier en HTTPS (hébergement statique), ouvrir l'URL, autoriser la caméra, puis « Ajouter à l'écran d'accueil » pour installer la PWA. Hors ligne ensuite grâce au service worker.

## Ce qui marche dans ce prototype

- Saisie article + billet client, calcul du rendu, suggestion de pièces (glouton).
- Caméra arrière, torche si l'appareil la propose, ou photo.
- Détection locale des pièces : segmentation sur fond sombre + composantes connexes, valeur estimée par **couleur** (cuivre 1/2/5 c, doré 10/20/50 c, bimétallique 1/2 €) et **diamètre** réel des pièces euros.
- Cercles dessinés sur l'image, **toucher un cercle ou une étiquette corrige sa valeur**.
- Gros chiffres : posé / manque-trop / nombre de pièces, verdict exact-manque-trop, vibration, voix française.
- Ajout manuel rapide en touchant les pièces, client suivant.
- Collecte d'exemples : photo + JSON étiqueté pour entraîner le vrai modèle.
- 100 % local, aucune image envoyée.

Testé : syntaxe JS, serveur HTTP 200, image synthétique 4 pièces dorées de 67 px → 4 composantes, 24,4 mm estimés → 50 c chacune → 2,00 €. **Pas testé sur vraies pièces ni vraie caméra de téléphone.**

## Limites honnêtes

- Ce n'est **pas** un modèle entraîné pièces euros. Xenova/Transformers.js générique (YOLOS-tiny ~30 Mo, DETR ~160 Mo) connaît les classes COCO (personne, voiture…), **pas les pièces euros**. Le brancher tel quel ne compterait pas l'argent.
- La vision classique exige : tapis sombre uni, pièces séparées à plat, bonne lumière, distance régulière (~25 cm, réglable), pas de reflets. Pièces qui se touchent, fond clair, ombres = erreurs.
- 10/20/50 c se ressemblent : seuls 2-4 mm de diamètre les séparent. Même chose 1 € / 2 €. Sans calibration distance, confusion possible → correction au toucher prévue.
- Ne jamais donner l'argent sur la seule foi du prototype : vérifier le verdict et les étiquettes.

## Pour une vraie précision caisse

1. Collecter avec le bouton intégré **300 à 800 photos** de la caisse réelle : toutes dénominations, faces pile/face, lumières, fonds, pièces seules et en groupes étiquetés. Datasets publics de départ : Euro Coins 8 classes (Ultralytics/Kaggle, 147 images), LibreYOLO coins (générique, pas euros).
2. Entraîner un petit détecteur **YOLO11n / YOLOv8n** 8 classes (Colab gratuit suffit), exporter **ONNX quantifié** (~3-6 Mo).
3. Remplacer `detectCoins()` dans `app.js` par l'inférence navigateur : Transformers.js si le modèle est converti au format compatible, sinon `onnxruntime-web` (WebGPU/WASM), dans un Web Worker.
4. Valider sur photos jamais vues : viser >98 % par pièce et 0 erreur de somme sur 100 rendus réels avant usage confiant.
5. Garder correction au toucher et verdict manque/trop : à la caisse, l'humain valide.

Licences à vérifier avant usage commercial : dataset choisi, poids YOLO (Ultralytics AGPL ou licence commerciale), modèle final.

## v2 — correction détection (retour test Mou, 22 déc. 2026)

La v1 ne détectait pas les vraies pièces : seuil absolu de luminosité pensé pour
tapis sombre. Sur comptoir clair/bois, le fond entier passait le seuil, devenait
une seule composante rejetée, résultat 0 pièce.

v2 (`detection.js`, partagé navigateur + Node) :
- soustraction du fond estimé sur les bords de l'image (fond clair OU sombre) ;
- candidats Otsu clair-sur-foncé / foncé-sur-clair, choix du plus « rond » ;
- fermeture morphologique + remplissage des trous (reflets) ;
- taille min abaissée, capture 800 px, `object-fit: contain` (cercles alignés) ;
- debug : masque rouge affichable, méthode/fond/essais dans Réglages ;
- comptage en continu optionnel, calibration échelle avec une pièce de 50 c ;
- photo analysée affichée sous les cercles.
Tests synthétiques variés : `node test-detection.js` (tapis sombre, comptoir
clair, bois, blanc petites pièces, bruit fort, aucune pièce) — tous verts.
Reste non prouvé sur vraies pièces : retester en caisse, fond uni, pièces
séparées, cadre rempli ; correction au toucher toujours prévue.

## GitHub Pages

Repo séparé `caisse-pieces-pwa` (ne jamais mélanger avec toonCraft_fork, privé).
Workflow `.github/workflows/pages.yml` prêt. GitHub Pages gratuit exige un repo
**public** (privé = plan Pro/Team/Enterprise) : passage en public uniquement
avec accord explicite de Mou, puis Settings → Pages → Source : GitHub Actions.
URL attendue : https://mahoraiscode.github.io/caisse-pieces-pwa/

## v3 — calibration guidée + choix caméra (retour Mou, 22 déc. 2026)

Pages marche mais reconnaissance pièces insuffisante. Choix : **calibration
guidée**, pas OCR (chiffres en relief même couleur, orientation aléatoire,
reflets, faces nationales variées => OCR navigateur lourd et faux).

- Sélecteur d'appareil photo Android (`enumerateDevices`, libellés après
  autorisation), bascule avant/arrière, choix mémorisé (`localStorage`),
  torche selon objectif, résolution/libellé affichés. Éviter le grand-angle.
- Assistant calibration : poser chaque pièce seule, toucher sa valeur,
  Capturer. Empreinte mémorisée localement : chromaticité globale/centre/
  anneau (sépare 1 €/2 € bimétalliques), contraste centre-anneau, luminosité
  relative au fond, texture, diamètre. Jusqu'à 6 captures par pièce (pile/face).
- Reconnaissance par plus proche empreinte + taille (échelle estimée depuis
  la scène), confiance % affichée, ⚠️ si <50 %, correction au toucher.
  Sans calibration : fallback famille couleur + taille.
- Honnête : 10/20/50 c même alliage doré, seul le diamètre sépare
  (19,75/22,25/24,25 mm) => même fond, même distance, même objectif
  qu'à la calibration. Tests synthétiques calibration 8/8 + scène mixte
  7 pièces exacte + 4×50 c = 2,00 € : `node test-detection.js`.

## v4 — faux positifs bois veiné (capture réelle Mou, 22 déc. 2026)

Capture Android réelle : 1 pièce de 50 c sur bois, l'app affichait des
dizaines de « 1 € » minuscules sur la texture. Reproduit en local sur la
zone caméra extraite de la capture : 35 pièces détectées, vraie pièce
158 px, faux positifs ≤ 38 px. Causes : taille min absolue 18 px, et score
de méthode en SOMME (inventer 35 pièces battait en trouver 1 vraie).

Corrections :
- diamètre minimum relatif : 8,5 % du petit côté de l'image (plancher auto,
  le curseur ne peut plus descendre en dessous) ;
- flou 3×3 ×2 + ouverture morphologique : casse les veines fines du bois ;
- forme stricte : aspect 0,76–1,32, remplissage ≥ 0,56, circularité ≥ 0,52 ;
- contraste de bord : anneau intérieur vs extérieur, rejet si < 18 ;
- cohérence de taille : tout ce qui fait < 48 % de la plus grande pièce est
  de la texture (pièces euros : ratio max 1,58) ; plafond 14 pièces ;
- score de méthode en qualité MOYENNE, pénalité au-delà de 8 pièces ;
- capture réduite à 900 px max (texture lissée, plus rapide) ;
- calibration durcie : une seule pièce, grande (≥ 16 % du petit côté),
  dans le cercle guide au centre, sinon rejet avec raison affichée
  (trop petite / hors centre / multiple) — on ne mémorise plus le fond ;
- responsive mobile : en-tête et somme ne débordent plus à droite.
Résultat sur la capture Mou : exactement 1 pièce, 50 c. Tests ajoutés :
bois veiné portrait 1×50 c, bois sans pièce = 0, bois 4×50 c = 2,00 €,
validation calibration (bonne/petite/hors-centre/multiple).

## v8 — mode modèle entraîné (expérimental, 22 déc. 2026)

Demande Mou : essayer YOLO. Le clone officiel YOLOX a échoué un contrôle
de sécurité d'exécution côté agent : code et poids officiels non utilisés.
À la place : détecteur nano anchor-free (style YOLOX, 0,78 M paramètres)
écrit et entraîné ici, CPU sans GPU (~35 min au total, 2 phases).

Données :
- Kaggle `janstaffa/euro-coins-dataset`, **Apache 2.0** : 150 images
  720x960, 336 boîtes, 8 classes (1c:41, 2c:51, 5c:56, 10c:32, 20c:50,
  50c:27, 1€:51, 2€:28). 120 train / 30 test jamais vues.
- Roboflow Euro Coins Detection (7 877 images, CC BY 4.0) : téléchargement
  exige une clé API Roboflow, non récupéré.
- HF EURO_Coin_Dataset (12 878 images classification) : CC BY-NC 4.0,
  recherche non commerciale, écarté pour la caisse.
- Scènes synthétiques : crops pièces Kaggle collés à taille réelle relative
  sur bois de Mou/fonds variés, ombres, rotations, jitter.
- **Vidéo Mou (26,7 s, 1080x2400, 800 frames)** : 27 frames extraites
  (1/s). Étiquetage visuel de 3 frames, split temporel : train f_003
  (18 pièces) + f_008 (22), test f_025 (22, jamais entraînée). Même tas
  de pièces toute la vidéo : le split temporel évite les frames quasi
  identiques mais pas la fuite d'arrangement, à dire honnêtement.
  Sommes étiquetées 647/619/675 c pour le même tas : incertitude
  d'étiquetage réelle sur 10/20/50c et cuivre, ~±50 c.

Résultats (seuil 0,35, CPU) :
- Kaggle test 30 images : somme exacte 14/30, ~49/63 pièces bonne valeur.
- Photos Mou : 20c seule exacte ; 3x50c détectées mais lues 20/10/20 ;
  50+20+10c : 1 pièce vue ; capture sombre 50+20+20 : 2 pièces fausses.
- Vidéo test f_025 (pièces minuscules, loin) : 1 pièce vue sur 22.
- Classique v7 sur ses cas : 80c et 150c exacts, 90c exact. **Le modèle
  ne bat pas encore le classique** : mode optionnel décoché par défaut,
  classique + calibration = secours, correction au toucher gardée.

Modèle ONNX 3,15 Mo (livré en base64 texte 4,1 Mo, push connecteur
UTF-8), entrée 320x320 recadrage carré central, ONNX Runtime Web WASM,
~10 ms CPU ici, téléphone à mesurer (affiché dans l'app).
Prochaine étape précision : plus de photos/vidéos étiquetées caisse réelle
(arrangements différents), puis réentraîner.
