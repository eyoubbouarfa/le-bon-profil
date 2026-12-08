# Le bon profil

Appli web (une seule page, sans serveur) qui réécrit un CV réel pour un poste visé, avec Gemini.
Mêmes entreprises, mêmes dates, mêmes faits : seuls les intitulés (alignés sur des intitulés réels), les missions mises en avant et le vocabulaire changent.

- Fonctionne dans le navigateur, sur PC et téléphone.
- La clé Gemini reste dans le navigateur (localStorage). Aucun CV n'est stocké.
- Bibliothèques incluses dans `lib/` : mammoth (lecture .docx, BSD-2), docx (export Word, MIT).
