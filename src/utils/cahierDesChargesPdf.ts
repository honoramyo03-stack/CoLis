import { jsPDF } from 'jspdf';

function normalizePdfStr(raw: string): string {
  return raw
    .replace(/→/g, '->')
    .replace(/[—–]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/…/g, '...')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/€/g, 'EUR')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[^\x20-\xFF]/g, ' ')
    .trim();
}

export function buildCahierDesChargesPdfDoc(): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 18) {
      doc.addPage();
      y = 18;
    }
  };

  const addSectionTitle = (title: string) => {
    ensureSpace(14);
    y += 3;
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(margin, y - 4.5, contentWidth, 8.5, 1.5, 1.5, 'F');
    doc.setFillColor(4, 120, 87);
    doc.rect(margin, y - 4.5, 2.2, 8.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(normalizePdfStr(title), margin + 5, y + 1.2);
    y += 9;
  };

  const addSubTitle = (subtitle: string) => {
    ensureSpace(10);
    y += 1.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    doc.setTextColor(4, 120, 87);
    doc.text(normalizePdfStr(subtitle), margin, y);
    y += 5;
  };

  const addParagraph = (text: string) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const lines = doc.splitTextToSize(normalizePdfStr(text), contentWidth);
    const needed = lines.length * 4.3 + 2.5;
    ensureSpace(needed);
    doc.text(lines, margin, y);
    y += needed;
  };

  const addBullet = (label: string, text: string) => {
    const full = label ? `${label} : ${text}` : text;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    const lines = doc.splitTextToSize(normalizePdfStr(full), contentWidth - 6);
    const needed = lines.length * 4.2 + 1.6;
    ensureSpace(needed);

    doc.setFillColor(4, 120, 87);
    doc.circle(margin + 1.8, y - 1.1, 0.8, 'F');

    if (label) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      const labelClean = normalizePdfStr(`${label} : `);
      const firstLineRest = lines[0].startsWith(labelClean)
        ? lines[0].slice(labelClean.length)
        : lines[0];
      doc.text(labelClean, margin + 5, y);
      const labelW = doc.getTextWidth(labelClean);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      if (lines[0].startsWith(labelClean)) {
        doc.text(firstLineRest, margin + 5 + labelW, y);
        if (lines.length > 1) {
          doc.text(lines.slice(1), margin + 5, y + 4.2);
        }
      } else {
        doc.text(lines, margin + 5, y + 4.2);
        y += 4.2;
      }
    } else {
      doc.setTextColor(51, 65, 85);
      doc.text(lines, margin + 5, y);
    }
    y += lines.length * 4.2 + 1.6;
  };

  const addTable = (
    headers: string[],
    colWidths: number[],
    rows: string[][]
  ) => {
    const drawTableHeader = () => {
      doc.setFillColor(15, 23, 42);
      doc.rect(margin, y, contentWidth, 7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      let x = margin + 2;
      for (let i = 0; i < headers.length; i++) {
        doc.text(normalizePdfStr(headers[i]), x, y + 4.8);
        x += colWidths[i];
      }
      y += 7;
    };

    ensureSpace(16);
    drawTableHeader();

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const wrappedCols = row.map((cell, idx) =>
        doc.splitTextToSize(normalizePdfStr(cell), colWidths[idx] - 3)
      );
      const maxLines = Math.max(1, ...wrappedCols.map((c) => c.length));
      const rowH = maxLines * 3.8 + 3;

      if (y + rowH > pageHeight - 18) {
        doc.addPage();
        y = 18;
        drawTableHeader();
      }

      if (r % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentWidth, rowH, 'F');
      }

      let x = margin + 2;
      for (let c = 0; c < row.length; c++) {
        doc.setFont('helvetica', c === 0 ? 'bold' : 'normal');
        doc.setFontSize(8);
        doc.setTextColor(c === 0 ? 15 : 51, c === 0 ? 23 : 65, c === 0 ? 42 : 85);
        doc.text(wrappedCols[c], x, y + 4);
        x += colWidths[c];
      }

      y += rowH;
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y, margin + contentWidth, y);
    }
    y += 4;
  };

  // --- Cover Header Banner ---
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y, contentWidth, 34, 2.5, 2.5, 'F');
  doc.setFillColor(4, 120, 87);
  doc.rect(margin, y, 4, 34, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text('TanaColis', margin + 10, y + 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(167, 243, 208);
  doc.text('CAHIER DES CHARGES FONCTIONNEL ET TECHNIQUE', margin + 10, y + 18.5);

  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    'Axe Antananarivo - Toamasina - Soanierana-Ivongo - Mananara Nord (RN5, Madagascar)',
    margin + 10,
    y + 26
  );

  y += 40;

  // Document Metadata Card
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentWidth, 16, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text('Plateforme : Web & Mobile PWA installable', margin + 4, y + 6);
  doc.text('Base de donnees : Firebase Firestore + Auth', margin + 96, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  const dateLabel = new Date().toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  doc.text(normalizePdfStr(`Date d'edition : ${dateLabel}`), margin + 4, y + 12);
  doc.text('Architecture : React 19 / TypeScript / Express / Workbox', margin + 96, y + 12);
  y += 22;

  // SECTION 1
  addSectionTitle('1. Presentation generale et objectifs du projet');
  addParagraph(
    "TanaColis est une plateforme logistique dediee au transport et a la tracabilite des colis sur le corridor Antananarivo - Toamasina - Soanierana-Ivongo - Mananara Nord (RN5), extensible a tout le reseau national."
  );
  addBullet(
    'Tracabilite de bout en bout',
    'Suivre chaque colis depuis le guichet de depart jusqua la remise finale au destinataire via points de controle horodates.'
  );
  addBullet(
    'Resilience terrain hors-ligne',
    'Permettre aux agents en zone a faible reseau de scanner et pointer les colis avec mise en file locale et synchronisation automatique.'
  );
  addBullet(
    'Securite des retraits et caisses',
    'Garantir la remise au bon destinataire (code secret a 4 chiffres, photo, signature tactile) et le suivi journalier des encaissements.'
  );
  addBullet(
    'Transparence client',
    'Offrir un suivi public sans exposition de donnees personnelles (PII), un simulateur tarifaire et des alertes WhatsApp/SMS en un clic.'
  );

  // SECTION 2
  addSectionTitle('2. Utilisateurs cibles et matrice des roles (RBAC)');
  addParagraph(
    "La plateforme gere 8 roles natifs et permet a l'administration de creer des roles personnalises en combinant librement 15 permissions granulaires."
  );
  addTable(
    ['Role', 'Portails accessibles', 'Principales responsabilites'],
    [38, 42, 100],
    [
      ['Super Administrateur', 'Admin + Agent + Public', 'Acces total, coffre-fort immuable, purge controlee, simulation de roles, gestion globale.'],
      ['Administrateur', 'Admin + Agent + Public', 'Gestion des colis, agences, points de controle, tarifs, flotte, agents, clients, caisses et litiges.'],
      ["Responsable d'agence", 'Admin (perimetre) + Agent', 'Supervision des colis, equipe, vehicules, clients, rapports de caisse, litiges et livraisons.'],
      ["Agent d'agence", 'Portail Agent', 'Scan QR/Code-barres/manuel, pointage d etapes, chargement en lot, paiements, clients, alertes client.'],
      ['Chauffeur / Transporteur', 'Portail Agent', 'Pointage chargement, depart vehicule et passage aux points de transit du corridor.'],
      ['Livreur', 'Portail Agent', 'Mise en livraison et confirmation finale (code retrait 4 chiffres, photo, signature tactile).'],
      ['Client / Expediteur', 'Portail Public / Client', 'Suivi, simulation prix, demandes denvoi, consultation du code retrait, PDF mouvements, litiges.'],
      ['Destinataire', 'Portail Public', 'Suivi en ligne via code unique, consultation progression et signalement de litige.'],
    ]
  );

  // SECTION 3
  addSectionTitle('3. Specifications fonctionnelles detaillees');

  addSubTitle('3.1 Portail Public et Espace Client (/)');
  addParagraph(
    "Navigation dynamique gerant l'historique navigateur : le bouton Retour restitue etape par etape les pages et colis deja consultes."
  );
  addBullet(
    'Suivi de colis en temps reel',
    'Recherche par code AAMMJJ-NNNN ou scan QR / Code-barres (camera directe ou piece jointe image), jauge de progression, carte Leaflet/OpenStreetMap, schema lineaire du corridor et PDF des mouvements.'
  );
  addBullet(
    "Simulateur de prix d'envoi",
    'Calcul automatique en Ariary (MGA) selon origine, destination, poids (kg), dimensions LxlxH (volume m3), mode (Standard, Express, Fret ou personnalise), option Fragile, assurance et remise promo.'
  );
  addBullet(
    'Grilles tarifaires et Agences',
    'Consultation publique des tarifs actifs, delais estimes, adresses, telephones, horaires et statuts des agences.'
  );
  addBullet(
    'Mes expeditions & demandes',
    "Creation de demandes d'envoi avec photos multi-vues, affichage du code secret de retrait (4 chiffres), partage direct WhatsApp au destinataire et suivi des reponses aux litiges."
  );

  addSubTitle('3.2 Portail Agent Terrain (/agent-rn5)');
  addBullet(
    'Scan et pointage unitaire intelligent',
    'Lecteur camera + piece jointe + saisie manuelle. Selecteur de points de transit (radio / liste deroulante / saisie libre) avec blocage automatique des points deja depasses.'
  );
  addBullet(
    'Preuve de livraison finale securisee',
    'Controle obligatoire du code secret de retrait a 4 chiffres du destinataire (contournement reserve aux responsables), photo de livraison, signature tactile et code PIN agent.'
  );
  addBullet(
    'Chargement en lot (Manifeste vehicule)',
    'Scan ou ajout en chaine de colis sur un meme vehicule, jauge de capacite en kg en temps reel et generation immediate du Bordereau de route PDF avec visas Agent et Chauffeur.'
  );
  addBullet(
    'Mode hors-ligne et synchronisation',
    'Cache local des donnees operationnelles et file dattente des pointages sans reseau avec synchronisation automatique des le retour Internet.'
  );
  addBullet(
    'File filtree, caisse et alertes client',
    'Filtres Mon agence / A livrer-Retrait / Tout le reseau, bandeau Ma caisse du jour et boutons WhatsApp Destinataire, SMS Destinataire, WhatsApp Expediteur et Copier en un clic.'
  );

  addSubTitle("3.3 Console d'Administration (/admin-rn5)");
  addBullet(
    'Tableau de bord KPI et graphiques',
    'Indicateurs temps reel, synthese Caisse du jour et 4 graphiques de repartition (statuts, destinations, departs, volume journalier).'
  );
  addBullet(
    'Gestion complete des colis',
    'Creation/edition, etiquette QR & Code128 imprimable/PDF, mouvements PDF, correction manuelle de statut avec justification obligatoire, archivage et suppression.'
  );
  addBullet(
    'Gestion equipe, agences, flotte et tarifs',
    'Profils agents avec permissions sur mesure, liens speciaux portail, connexion par nom d agent, simulation de role, CRUD agences/checkpoints/vehicules/clients/tarifs et listes personnalisables.'
  );
  addBullet(
    'Suivi de caisse journalier et rapports',
    'Filtres par periode (Aujourd hui, Hier, 7j, 30j, Date precise) et agence, ventilation par mode de paiement (Especes, MVola, Orange Money, Airtel Money) et par agence, PDF Cloture de caisse et exports CSV/Excel/PDF.'
  );
  addBullet(
    'Litiges et coffre-fort immuable',
    'Traitement des reclamations clients avec reponse textuelle et double sauvegarde automatique dans vaultArchive accessible au Super Administrateur.'
  );

  // SECTION 4
  addSectionTitle("4. Regles metier et cycle de vie d'un colis");
  addBullet(
    'Codification unique',
    'Code de suivi AAMMJJ-NNNN genere atomiquement par compteur journalier transactionnel (jusqua 5 000 colis/jour) + recu REC-AAMMJJ-NNNN + code secret de retrait 4 chiffres prive.'
  );
  addBullet(
    'Confidentialite stricte',
    'Le code secret de retrait nest jamais affiche sur letiquette exterieure du colis ni dans la vue publique anonyme trackingPublic.'
  );
  addTable(
    ['Code statut', 'Libelle officiel', 'Avancement'],
    [42, 108, 30],
    [
      ['enregistre', "Enregistre a l'agence", '10 %'],
      ['en_attente_depart', 'En attente de depart', '22 %'],
      ['en_transit', 'En transit (Tana -> Toamasina)', '42 %'],
      ['arrive_toamasina', 'Arrive au hub Toamasina', '58 %'],
      ['en_route_mananara', 'En route vers Mananara Nord', '74 %'],
      ['arrive_agence', "Arrive a l'agence de destination", '86 %'],
      ['en_livraison', 'En cours de livraison', '94 %'],
      ['livre', 'Livre au destinataire (cloture)', '100 %'],
      ['en_retard', 'En retard (Trajet / Meteo)', '55 %'],
      ['signale_perdu', 'Colis signale / incident', '50 %'],
      ['annule', 'Expedition annulee (cloture)', '0 %'],
    ]
  );

  // SECTION 5
  addSectionTitle('5. Architecture technique, API et base de donnees');
  addSubTitle('5.1 Stack applicative');
  addBullet(
    'Frontend',
    'React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons, Leaflet + OpenStreetMap, QRCode, jsQR, Code128 SVG/Canvas, jsPDF.'
  );
  addBullet(
    'PWA Installable',
    'vite-plugin-pwa avec Service Worker Workbox, Web App Manifest complet, icones 192px/512px/maskable/Apple Touch et invite d installation integree.'
  );
  addBullet(
    'API Serveur Express (/api/*)',
    '/api/v1/health, /api/v1/integrations/capabilities, /api/labels/:code/qrcode.svg, /api/labels/:code/barcode.svg, /api/v1/notifications/dispatch, /api/v1/payments/mobile-money/init, /api/v1/gps/telemetry.'
  );

  addSubTitle('5.2 Modele de donnees Firestore et regles de securite');
  addBullet(
    'Collections publiques sans PII',
    'trackingPublic (+ events), agencies, tariffs, checkpoints, catalogOptions, portalAccess.'
  );
  addBullet(
    'Collections operationnelles et identite',
    'parcels (+ events, photos), customers (+ photos), vehicles (+ photos), disputes, counters, users (+ photos), admins, staffInvites, staffAliases, activityLogs.'
  );
  addBullet(
    'Coffre-fort immuable',
    'vaultArchive (+ photos) : copie protegee en ecriture seule (suppression et modification bloquees par firestore.rules).'
  );

  // SECTION 6
  addSectionTitle('6. Exigences non fonctionnelles et evolutivite');
  addBullet(
    'Ergonomie mobile terrain',
    'Boutons tactiles >= 44 px, champs adaptatifs (boutons radio pour choix courts, listes deroulantes au-dela), compression automatique des photos avant envoi.'
  );
  addBullet(
    'Securite et auditabilite',
    'Validation stricte des champs et roles dans firestore.rules, journalisation de chaque scan et correction manuelle avec horodatage et identite de l acteur.'
  );
  addBullet(
    'Extensibilite',
    'Contrats REST prets pour le branchement direct d operateurs Mobile Money (MVola, Orange Money, Airtel Money), passerelles SMS/WhatsApp Business et balises GPS.'
  );

  // Add running footers with page numbers
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('TanaColis Madagascar - Cahier des charges plateforme', margin, pageHeight - 8.5);
    doc.text(`Page ${i} / ${totalPages}`, pageWidth - margin, pageHeight - 8.5, {
      align: 'right',
    });
  }

  return doc;
}

export function downloadCahierDesChargesPdf(): void {
  const doc = buildCahierDesChargesPdfDoc();
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cahier-des-charges-tanacolis.pdf';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
