"""Renomme "Bulbizarre (1G).png" en "1 Bulbizarre.png", etc.

Utilisation : placer ce script dans le dossier des images, puis le lancer.
"""
import re
import unicodedata
from pathlib import Path

NOMS = """
Bulbizarre, Herbizarre, Florizarre, Salamèche, Reptincel, Dracaufeu, Carapuce,
Carabaffe, Tortank, Chenipan, Chrysacier, Papilusion, Aspicot, Coconfort,
Dardargnan, Roucool, Roucoups, Roucarnage, Rattata, Rattatac, Piafabec,
Rapasdepic, Abo, Arbok, Pikachu, Raichu, Sabelette, Sablaireau, Nidoran♀,
Nidorina, Nidoqueen, Nidoran♂, Nidorino, Nidoking, Mélofée, Mélodelfe, Goupix,
Feunard, Rondoudou, Grodoudou, Nosferapti, Nosferalto, Mystherbe, Ortide,
Rafflesia, Paras, Parasect, Mimitoss, Aéromite, Taupiqueur, Triopikeur,
Miaouss, Persian, Psykokwak, Akwakwak, Férosinge, Colossinge, Caninos,
Arcanin, Ptitard, Têtarte, Tartard, Abra, Kadabra, Alakazam, Machoc,
Machopeur, Mackogneur, Chétiflor, Boustiflor, Empiflor, Tentacool,
Tentacruel, Racaillou, Gravalanch, Grolem, Ponyta, Galopa, Ramoloss,
Flagadoss, Magnéti, Magnéton, Canarticho, Doduo, Dodrio, Otaria, Lamantine,
Tadmorv, Grotadmorv, Kokiyas, Crustabri, Fantominus, Spectrum, Ectoplasma,
Onix, Soporifik, Hypnomade, Krabby, Krabboss, Voltorbe, Électrode,
Noeunoeuf, Noadkoko, Osselait, Ossatueur, Kicklee, Tygnon, Excelangue,
Smogo, Smogogo, Rhinocorne, Rhinoféros, Leveinard, Saquedeneu, Kangourex,
Hypotrempe, Hypocéan, Poissirène, Poissoroy, Stari, Staross, M. Mime,
Insécateur, Lippoutou, Élektek, Magmar, Scarabrute, Tauros, Magicarpe,
Léviator, Lokhlass, Métamorph, Évoli, Aquali, Voltali, Pyroli, Porygon,
Amonita, Amonistar, Kabuto, Kabutops, Ptéra, Ronflex, Artikodin, Électhor,
Sulfura, Minidraco, Draco, Dracolosse, Mewtwo, Mew
"""
POKEMON = [nom.strip() for nom in NOMS.split(",")]

EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"}


def cle(nom):
    """Ignore les majuscules, accents, espaces, points et la mention (1G)."""
    nom = re.sub(r"\(\s*1\s*G\s*\)", "", nom, flags=re.IGNORECASE)
    nom = unicodedata.normalize("NFD", nom.casefold())
    return "".join(c for c in nom if c.isalnum() or c in "♀♂")


NUMEROS = {cle(nom): numero for numero, nom in enumerate(POKEMON, start=1)}
# Autres écritures possibles des deux Nidoran
for variante in ("nidoranf", "nidoranfemelle"):
    NUMEROS[variante] = 29
for variante in ("nidoranm", "nidoranmale"):
    NUMEROS[variante] = 32


def main():
    assert len(POKEMON) == 151
    dossier = Path(__file__).resolve().parent

    renommages, ignores, cibles = [], [], set()
    for fichier in sorted(dossier.iterdir()):
        if not fichier.is_file() or fichier.suffix.lower() not in EXTENSIONS:
            continue
        numero = NUMEROS.get(cle(fichier.stem))
        if numero is None:
            ignores.append((fichier.name, "nom non reconnu"))
            continue
        cible = dossier / f"{numero} {POKEMON[numero - 1]}{fichier.suffix}"
        if cible.exists() or cible in cibles:
            ignores.append((fichier.name, f"{cible.name} déjà pris"))
            continue
        cibles.add(cible)
        renommages.append((numero, fichier, cible))

    renommages.sort(key=lambda r: r[0])
    for _, fichier, cible in renommages:
        print(f"{fichier.name}  ->  {cible.name}")
    for nom, raison in ignores:
        print(f"IGNORÉ : {nom} ({raison})")

    if not renommages:
        print("Aucun fichier à renommer.")
    elif input(f"\nRenommer {len(renommages)} fichiers ? (o/n) ").strip().lower() == "o":
        for _, fichier, cible in renommages:
            fichier.rename(cible)
        print("Terminé !")
    else:
        print("Annulé, rien n'a été modifié.")


if __name__ == "__main__":
    main()
    input("\nAppuie sur Entrée pour fermer.")
