# Spécification de Sécurité Firestore — TanaColis RN5

## 1. Invariants de Données (Data Invariants)
1. **Identité vérifiée (`email_verified == true`)** : Aucune écriture authentifiée ni lecture de données personnelles (PII) n'est autorisée sans vérification d'e-mail Firebase.
2. **Zéro auto-élévation de privilège** : Un utilisateur créant son propre profil `/users/{uid}` ne peut s'attribuer que le rôle `client` et le statut `active` (jamais `super_admin`, `admin`, `agent`, `driver`, `courier`, ou `agency_manager`).
3. **Isolation PII (`trackingPublic` vs `parcels`)** : La collection publique `trackingPublic/{trackingCode}` ne contient aucune donnée personnelle (pas de téléphone, ni adresse complète, ni nom complet) et interdit `allow list` afin d'empêcher le moissonnage des codes de suivi.
4. **Verrouillage des statuts terminaux** : Une fois qu'un colis atteint un statut terminal (`livre` ou `annule`), seul un administrateur (`admin` / `super_admin`) peut modifier son statut avec justification.
5. **Intégrité temporelle & immuabilité** : `createdAt` doit être égal à `request.time` à la création et reste immuable ensuite ; `updatedAt` doit être égal à `request.time` à chaque mise à jour ; `createdByUid` et `trackingCode` sont immuables.
6. **Validation stricte des clés** : Chaque création vérifie `hasAll` + `hasOnly`, et chaque mise à jour applique `affectedKeys().hasOnly(...)` par action.

## 2. Les "Dirty Dozen" Payloads (Tentatives d'attaque bloquées)
1. **Self-Role Escalation** : `{ uid: "u1", email: "a@b.com", role: "super_admin", ... }` sur `/users/u1` -> `PERMISSION_DENIED`.
2. **Ghost Field Injection (Shadow Update)** : Mise à jour d'un colis avec un champ non autorisé `isVerified: true` -> `PERMISSION_DENIED`.
3. **ID Poisoning** : Création d'un colis avec un ID de 1500 caractères ou caractères invalides (`../hack`) -> `PERMISSION_DENIED`.
4. **Unverified Email Spoofing** : Jeton avec `email: "honoramyo01@gmail.com"` mais `email_verified: false` -> `PERMISSION_DENIED`.
5. **Public Tracking List Scraping** : Requête `list` sur `/trackingPublic` pour énumérer tous les colis -> `PERMISSION_DENIED`.
6. **PII Read by Unrelated Client** : Un client authentifié tente `get` sur `/parcels/TC-OTHER` dont il n'est pas `createdByUid` -> `PERMISSION_DENIED`.
7. **Terminal State Bypass** : Un livreur tente de repasser un colis `livre` à `en_transit` -> `PERMISSION_DENIED`.
8. **Timestamp Forgery** : Création d'un colis avec `createdAt` antidaté au lieu de `request.time` -> `PERMISSION_DENIED`.
9. **Immutable Owner Tampering** : Modification de `createdByUid` lors d'une mise à jour de colis -> `PERMISSION_DENIED`.
10. **Payload Exhaustion (Denial of Wallet)** : Injection d'une chaîne de 1 Mo dans `contentDescription` -> `PERMISSION_DENIED`.
11. **Non-Admin Tariff Tampering** : Un agent ou client tente de modifier `/tariffs/t1` -> `PERMISSION_DENIED`.
12. **Permanent Delete by Non-SuperAdmin** : Un agent ou administrateur standard tente de supprimer définitivement `/parcels/{id}` -> `PERMISSION_DENIED`.
