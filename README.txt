NET CHECK — version initiale
=============================

Application web installable (PWA), interface sombre.

Fonctions :
- Test de latence (ping indicatif) et jitter
- Test de débit descendant et montant via les endpoints publics Cloudflare
- Historique local (localStorage)
- Aucun cookie, compte, publicité, analytics ou tracker
- Cache des fichiers de l'application pour ouverture hors ligne (le Speedtest nécessite Internet)

Limites iOS :
- Safari/iOS ne fournit pas aux applications web le RSSI Wi-Fi en dBm, le SSID, la bande radio ou l'adresse IP locale.
- Un navigateur ne peut pas mesurer le débit LAN brut sans serveur local dédié.
- Le ping affiché est une latence HTTP vers Cloudflare, pas un ICMP ping réseau.
- Les mesures dépendent du serveur, de la connexion et des performances du navigateur. Elles sont indicatives.
- Les tests consomment des données mobiles si le Wi-Fi est désactivé (plusieurs dizaines de Mo).

Installation :
1. Héberger le contenu de ce dossier sur un site HTTPS (par exemple GitHub Pages ou un hébergement personnel).
2. Ouvrir l'URL dans Safari sur l'iPhone.
3. Partager > Sur l'écran d'accueil > Ajouter.
4. Lancer NET CHECK depuis l'icône.

Note confidentialité :
Aucun cookie ni système de suivi n'est intégré. Les requêtes de mesure sont envoyées à Cloudflare, qui peut traiter les données techniques nécessaires au service selon ses propres conditions et sa politique de confidentialité. L'historique reste dans le stockage local du navigateur.
