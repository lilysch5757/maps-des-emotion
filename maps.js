// attendre que tout le HTML soit chargé avant d'exécuter le JS
document.addEventListener("DOMContentLoaded", () => {

  // ---------- CONSTANTES ----------

  // limiter la carte à une zone autour de Metz (coins Sud-Ouest et Nord-Est)
  const METZ_BOUNDS = [[49.00, 6.05],[49.16, 6.35]];

  // zoom minimum autorisé
  const MIN_ZOOM = 12;

  // zoom maximum autorisé
  const MAX_ZOOM = 19;

  // clé utilisée dans localStorage pour stocker les plans enregistrés
  const PLANS_KEY = "emotion_maps_plans";

  // couleur par défaut de départ (bordeaux)
  const DEFAULT_HEX = "#2F6B4A";

  // palette de couleurs disponibles (6 émotions)
  const PALETTE = ["#2F6B4A","#9be42c","#99bef5","#672fbd","#941d53","#490f1b"];


  // ---------- MAP ----------

  // créer la carte Leaflet dans la div id="maps"
  const map = L.map("maps", {

    // position de départ (centre de Metz)
    center: [49.1193, 6.1757],

    // zoom initial
    zoom: 14,

    // zoom minimum autorisé
    minZoom: MIN_ZOOM,

    // zoom maximum autorisé
    maxZoom: MAX_ZOOM,

    // limites de déplacement : tu ne peux pas sortir de Metz
    maxBounds: METZ_BOUNDS,

    // enlever les boutons + / - 
    zoomControl: false
  });

  // charger la couche de tuiles OpenStreetMap
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {

    // attribution obligatoire OSM
    attribution:"© OpenStreetMap"
  }).addTo(map); // ajouter la couche à la carte


  // ---------- UI : BURGER + clic dehors ----------

  // récupérer le bouton burger
  const burger = document.getElementById("burgerMaps");

  // récupérer le menu latéral
  const sideMenu = document.getElementById("sideMenuMaps");

  // au clic sur le burger
  burger.addEventListener("click", (e) => {

    // empêcher le clic de remonter (sinon le document click fermerait le menu)
    e.stopPropagation();

    // ouvrir / fermer le menu
    sideMenu.classList.toggle("open");
  });

  // si on clique n'importe où sur la page
  document.addEventListener("click", (e) => {

    // si le menu n'est pas ouvert -> rien à faire
    if (!sideMenu.classList.contains("open")) return;

    // si on clique dans le menu ou sur le burger -> ne pas fermer
    if (sideMenu.contains(e.target) || burger.contains(e.target)) return;

    // sinon fermer le menu
    sideMenu.classList.remove("open");
  });


  // ---------- UI : ZOOM ----------

  // bouton zoom +
  const zoomInBtn = document.getElementById("zoomIn");

  // bouton zoom -
  const zoomOutBtn = document.getElementById("zoomOut");

  // slider de zoom
  const zoomRange = document.getElementById("zoomRange");

  // au clic sur zoom + -> zoom Leaflet
  zoomInBtn.addEventListener("click", () => map.zoomIn());

  // au clic sur zoom - -> zoom Leaflet
  zoomOutBtn.addEventListener("click", () => map.zoomOut());

  // quand on bouge le slider -> changer zoom Leaflet
  zoomRange.addEventListener("input", (e) => map.setZoom(Number(e.target.value)));

  // quand le zoom Leaflet change -> mettre à jour la valeur du slider
  map.on("zoomend", () => zoomRange.value = map.getZoom());


  // ---------- CANVAS ----------

  // récupérer ton canvas de dessin
  const canvas = document.getElementById("drawCanvas");

  // contexte 2D du canvas (alpha = transparence)
  const ctx = canvas.getContext("2d", { alpha:true });

  // redimensionner le canvas pour qu'il colle à l'écran (et au DPI)
  function resizeCanvas(){

    // devicePixelRatio = densité (retina = 2)
    const dpr = Math.max(1, window.devicePixelRatio || 1);

    // taille réelle du canvas (en pixels) pour être net
    canvas.width = Math.floor(innerWidth * dpr);
    canvas.height = Math.floor(innerHeight * dpr);

    // taille affichée (CSS) en px écran
    canvas.style.width = innerWidth + "px";
    canvas.style.height = innerHeight + "px";

    // appliquer une transformation pour dessiner en coordonnées “normales”
    ctx.setTransform(dpr,0,0,dpr,0,0);

    // redessiner tous les traits après resize
    redrawAll();
  }

  // au resize de la fenêtre -> resize canvas
  window.addEventListener("resize", resizeCanvas);

  // premier resize au chargement
  resizeCanvas();


  // calcul de mètres par pixel selon latitude + zoom (pour pinceau “réel”)
  function metersPerPixel(lat){
    const earth = 40075016.686; // circonférence approx (m)
    return earth * Math.cos(lat * Math.PI/180) / Math.pow(2, map.getZoom()+8);
  }

  // convertir un hex (#RRGGBB) en rgba(r,g,b,alpha)
  function hexToRgba(hex, a){
    const r = parseInt(hex.slice(1,3),16); // rouge
    const g = parseInt(hex.slice(3,5),16); // vert
    const b = parseInt(hex.slice(5,7),16); // bleu
    return `rgba(${r},${g},${b},${a})`; // string rgba
  }


  // ---------- DESSIN (ancré à la map) ----------

  // tableau qui contient tous les traits
  let strokes = [];

  // pile pour undo (historique arrière)
  let undoStack = [];

  // pile pour redo (historique avant)
  let redoStack = [];

  // couleur hex courante (celle choisie)
  let currentHex = DEFAULT_HEX;

  // couleur RGBA courante (avec transparence)
  let currentColor = hexToRgba(currentHex, 0.65);

  // taille du pinceau en “mètres” (pas en pixels)
  let widthM = 22;

  // mode de tracé : "draw" ou "erase"
  let mode = "draw";

  // outil courant : stylo/main/gomme
  let toolMode = "brush";

  // vrai si on est en train de dessiner (clic maintenu)
  let isDrawing = false;

  // trait en cours (pendant le drag)
  let activeStroke = null;

  // sauvegarder l'état actuel dans undo avant de modifier
  function pushUndo(){
    undoStack.push(JSON.stringify(strokes)); // sauvegarde profonde
    if (undoStack.length > 80) undoStack.shift(); // limite mémoire
    redoStack = []; // si on dessine, on annule l’historique redo
  }

  // désactiver navigation Leaflet pendant le dessin (évite déplacer la map)
  function disableMapNav(){
    map.dragging.disable();         // déplacement à la souris
    map.scrollWheelZoom.disable();  // zoom roulette
    map.doubleClickZoom.disable();  // zoom double-clic
  }

  // réactiver la navigation Leaflet
  function enableMapNav(){
    map.dragging.enable();
    map.scrollWheelZoom.enable();
    map.doubleClickZoom.enable();
  }

  // vérifier si le clic vient de l’UI (et pas de la map)
  function isUI(target){
    return !!target.closest(".bottom-bar, .right-rail, .burger-menu, .side-menu");
  }

  // dessiner un trait (un stroke) sur le canvas
  function drawStroke(s){

    // si aucun point, on dessine rien
    if (!s.points || s.points.length === 0) return;

    // latitude de référence (pour calcul taille)
    const latRef = s.points[0].lat;

    // convertir largeur en mètres -> pixels selon zoom
    const wPx = Math.max(1, s.widthM / metersPerPixel(latRef));

    // convertir chaque point (lat/lng) en pixels écran
    const pts = s.points.map(p => map.latLngToContainerPoint([p.lat, p.lng]));

    // arrondir le trait
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // largeur en pixels
    ctx.lineWidth = wPx;

    // si mode gomme
    if (s.mode === "erase"){
      ctx.globalCompositeOperation = "destination-out"; // efface
      ctx.strokeStyle = "rgba(0,0,0,1)";               // couleur “pleine”
    } 
    // sinon mode dessin
    else {
      ctx.globalCompositeOperation = "source-over"; // mélange superposition
      ctx.strokeStyle = s.color;                 // couleur du trait
    }

    // commencer un nouveau chemin
    ctx.beginPath();

    // commencer au premier point
    ctx.moveTo(pts[0].x, pts[0].y);

    // si un seul point, on fait un micro trait pour qu’il apparaisse
    if (pts.length === 1){
      ctx.lineTo(pts[0].x + 0.01, pts[0].y + 0.01);
    } 
    // sinon on fait une courbe douce
    else {
      for (let i=1; i<pts.length-1; i++){
        const midX = (pts[i].x + pts[i+1].x)/2; // milieu X
        const midY = (pts[i].y + pts[i+1].y)/2; // milieu Y
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY); // courbe
      }
      const last = pts[pts.length-1]; // dernier point
      ctx.lineTo(last.x, last.y);     // finir le trait
    }

    // dessiner le trait
    ctx.stroke();
  }

  // variable pour limiter redraw à 60fps max
  let raf = false;

  // redessiner tous les strokes (utile quand on bouge/zoom)
  function redrawAll(){
    if (raf) return; // si déjà en attente, ne pas relancer
    raf = true;

    requestAnimationFrame(() => {
      raf = false;

      // effacer tout le canvas
      ctx.clearRect(0,0,innerWidth,innerHeight);

      // léger blur pour effet “organique”
      ctx.filter = "blur(0.35px)";

      // dessiner chaque trait enregistré
      for (const s of strokes) drawStroke(s);

      // enlever le blur
      ctx.filter = "none";

      // remettre le mode normal
      ctx.globalCompositeOperation = "source-over";
    });
  }

  // à chaque déplacement ou zoom de la map -> redessiner au bon endroit
  map.on("move zoom", redrawAll);


  // ---------- OUTILS ----------

  // bouton stylo
  const toolBrush = document.getElementById("toolBrush");

  // bouton main (déplacement)
  const toolHand  = document.getElementById("toolHand");

  // bouton gomme
  const toolEraser = document.getElementById("toolEraser");

  // changer d’outil
  function setTool(t){
    toolMode = t; // stocker outil courant

    // mettre la classe active au bon bouton
    toolBrush.classList.toggle("active", t === "brush");
    toolHand.classList.toggle("active", t === "hand");
    toolEraser.classList.toggle("active", t === "eraser");

    // si outil main
    if (t === "hand"){
      canvas.style.pointerEvents = "none"; // désactiver dessin sur canvas
      enableMapNav();                     // réactiver déplacement map
      return;
    }

    // sinon on peut dessiner
    canvas.style.pointerEvents = "auto";

    // choisir le mode selon gomme ou stylo
    mode = (t === "eraser") ? "erase" : "draw";
  }

  // clic stylo -> activer stylo
  toolBrush.addEventListener("click", () => setTool("brush"));

  // clic main -> activer main
  toolHand.addEventListener("click", () => setTool("hand"));

  // clic gomme -> activer gomme
  toolEraser.addEventListener("click", () => setTool("eraser"));


  // ---------- COULEURS ----------

  // récupérer tous les boutons couleurs
  const colorButtons = document.querySelectorAll("#colorSelector .c");

  // mettre à jour la couleur des contours smileys (décor)
  function updateSmileys(){
    const happy = document.querySelector(".smiley.happy"); // smiley haut
    const angry = document.querySelector(".smiley.angry"); // smiley bas
    if (happy) happy.style.color = PALETTE[0];             // contour = couleur 1
    if (angry) angry.style.color = PALETTE[PALETTE.length-1]; // contour = couleur 6
  }

  // sélectionner une couleur
  function selectColor(hex){
    currentHex = hex;                     // mémoriser hex
    currentColor = hexToRgba(hex, 0.35);  // convertir en rgba transparent
    setTool("brush");                     // repasser en stylo
    // mettre "selected" sur la bonne couleur
    colorButtons.forEach(b => b.classList.toggle("selected", b.dataset.color === hex));
  }

  // quand on clique une couleur -> selectColor
  colorButtons.forEach(btn => btn.addEventListener("click", () => selectColor(btn.dataset.color)));

  // activer visuellement la couleur par défaut (sans clic)
  const defaultBtn = [...colorButtons].find(b => b.dataset.color === DEFAULT_HEX);
  if (defaultBtn) defaultBtn.classList.add("selected");

  // appliquer la couleur aux smileys
  updateSmileys();


  // ---------- COORDS SAFE (Leaflet officiel) ----------

  // convertir un événement (souris/touch) en lat/lng correct
  function getLatLngFromEvent(ev){
  const e = (ev.touches && ev.touches[0]) ? ev.touches[0] : ev;
  if (!e) return null;

  const rect = map.getContainer().getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  return map.containerPointToLatLng([x, y]);
}


  // ---------- DESSIN : handlers génériques ----------

  // démarrer un trait
  function startDraw(ev){

    // si outil main -> ne pas dessiner
    if (toolMode === "hand") return;

    // si clic sur interface -> ignorer
    if (isUI(ev.target)) return;

    // récupérer lat/lng à partir de l'événement
    const ll = getLatLngFromEvent(ev);

    // si on n'arrive pas à obtenir une coord -> stop
    if (!ll) return;

    // empêcher comportements par défaut (scroll, etc.)
    ev.preventDefault?.();

    // état : on dessine
    isDrawing = true;

    // sauver l’état pour undo
    pushUndo();

    // empêcher map de bouger pendant dessin
    disableMapNav();

    // créer le stroke en cours
    activeStroke = {
      mode,                   // draw ou erase
      color: currentColor,    // couleur actuelle
      widthM,                 // taille “réelle”
      points:[{lat: ll.lat, lng: ll.lng}] // premier point lat/lng
    };

    // ajouter ce stroke à la liste globale
    strokes.push(activeStroke);

    // redessiner
    redrawAll();
  }

  // continuer un trait
  function moveDraw(ev){

    // si pas en train de dessiner -> stop
    if (!isDrawing || !activeStroke) return;

    // obtenir lat/lng
    const ll = getLatLngFromEvent(ev);

    // si pas de coord -> stop
    if (!ll) return;

    // empêcher scroll/gestures
    ev.preventDefault?.();

    // récupérer les points
    const pts = activeStroke.points;

    // dernier point
    const last = pts[pts.length-1];

    // différence de distance entre le nouveau point et l'ancien
    const dLat = ll.lat - last.lat;
    const dLng = ll.lng - last.lng;

    // si trop petit mouvement -> ignorer (optimisation)
    if ((dLat*dLat + dLng*dLng) < 0.000000002) return;

    // ajouter le nouveau point
    pts.push({lat: ll.lat, lng: ll.lng});

    // redessiner
    redrawAll();
  }

  // finir un trait
  function endDraw(){
    if (!isDrawing) return;   // si on ne dessinait pas -> stop
    isDrawing = false;        // arrêter
    activeStroke = null;      // vider stroke en cours

    // si pas en mode main -> on réactive la navigation map
    if (toolMode !== "hand") enableMapNav();

    // redessiner
    redrawAll();
  }


  // ---------- EVENTS : Pointer si possible, sinon Mouse/Touch ----------

  // tester si le navigateur supporte PointerEvent
  const supportsPointer = "PointerEvent" in window;

  // si pointer est supporté
  if (supportsPointer){

    // au pointerdown -> startDraw
    canvas.addEventListener("pointerdown", (e) => {
      startDraw(e);
      // capture du pointer (suivre même si on sort du canvas)
      try { canvas.setPointerCapture(e.pointerId); } catch(_) {}
    }, { passive:false });

    // pointermove -> moveDraw
    canvas.addEventListener("pointermove", moveDraw, { passive:false });

    // pointerup -> endDraw
    canvas.addEventListener("pointerup", endDraw);

    // pointercancel -> endDraw (si interruption)
    canvas.addEventListener("pointercancel", endDraw);

  } else {

    // fallback souris
    canvas.addEventListener("mousedown", startDraw);
    window.addEventListener("mousemove", moveDraw);
    window.addEventListener("mouseup", endDraw);

    // fallback tactile
    canvas.addEventListener("touchstart", startDraw, { passive:false });
    canvas.addEventListener("touchmove", moveDraw, { passive:false });
    canvas.addEventListener("touchend", endDraw);
    canvas.addEventListener("touchcancel", endDraw);
  }


  // ---------- UNDO / REDO ----------

  // bouton undo
  const toolUndo = document.getElementById("toolUndo");

  // bouton redo
  const toolRedo = document.getElementById("toolRedo");

  // undo : revenir à l'état précédent
  toolUndo.addEventListener("click", () => {
    if (!undoStack.length) return;              // rien à annuler
    redoStack.push(JSON.stringify(strokes));    // sauver état actuel dans redo
    strokes = JSON.parse(undoStack.pop());      // restaurer dernier undo
    redrawAll();                                // redessiner
  });

  // redo : refaire l'état annulé
  toolRedo.addEventListener("click", () => {
    if (!redoStack.length) return;              // rien à refaire
    undoStack.push(JSON.stringify(strokes));    // sauver état actuel dans undo
    strokes = JSON.parse(redoStack.pop());      // restaurer dernier redo
    redrawAll();                                // redessiner
  });


  // ---------- LOAD PLAN via ?plan=IDX ----------

  // lire l’index plan dans l’URL (maps.html?plan=2)
  function getPlanIndexFromURL(){
    const p = new URLSearchParams(location.search); // lire paramètres url
    const v = p.get("plan");                        // récupérer "plan"
    return v === null ? null : Number(v);           // convertir en number
  }

  // charger un plan depuis localStorage
  function loadPlanFromStorage(idx){
    const plans = JSON.parse(localStorage.getItem(PLANS_KEY) || "[]"); // tous les plans
    const plan = plans[idx];                                          // plan demandé
    if (!plan) return;                                                // si inexistant stop
    strokes = plan.strokes || [];                                     // restaurer strokes
    if (plan.center && plan.zoom) map.setView([plan.center.lat, plan.center.lng], plan.zoom); // recadrer map
    redrawAll();                                                      // redessiner
  }

  // récupérer idx depuis URL
  const planIdx = getPlanIndexFromURL();

  // si idx valide -> charger
  if (planIdx !== null && !Number.isNaN(planIdx)) loadPlanFromStorage(planIdx);


  // ---------- CAPTURE PNG SANS UI ----------

  // fonction qui fait une capture sans menus / barres
  async function capturePNGNoUI(){

    // éléments à cacher
    const hideEls = [
      document.querySelector(".bottom-bar"),
      document.querySelector(".right-rail"),
      document.querySelector(".burger-menu"),
      document.querySelector(".side-menu")
    ];

    // sauvegarder l'ancien display pour les remettre après
    const prev = hideEls.map(el => el ? el.style.display : null);

    // cacher les éléments UI
    hideEls.forEach(el => el && (el.style.display = "none"));

    // recalcul Leaflet (sinon html2canvas peut capturer mal)
    map.invalidateSize(true);

    // capturer la zone sans UI
    const node = document.getElementById("captureArea");
    const shot = await html2canvas(node, { useCORS:true, allowTaint:true, logging:false });

    // remettre l'UI comme avant
    hideEls.forEach((el,i) => el && (el.style.display = prev[i] || ""));

    // retourner l'image PNG base64
    return shot.toDataURL("image/png");
  }


  // ---------- TELECHARGER ----------

  // bouton télécharger
  document.getElementById("download").addEventListener("click", async () => {

    // générer le png sans UI
    const png = await capturePNGNoUI();

    // créer un lien de téléchargement
    const a = document.createElement("a");
    a.href = png;                       // contenu image
    a.download = "maps_capture.png";    // nom du fichier
    a.click();                          // déclencher téléchargement
  });


  // ---------- ENREGISTRER ----------

  // bouton enregistrer
  document.getElementById("savePlan").addEventListener("click", async () => {

    // demander le nom du plan
    const name = prompt("Nom de la map :");
    if (!name) return;

    // demander le nom du créateur
    const creator = prompt("Ton nom (créateur) :") || "anonyme";

    // faire la capture PNG sans UI
    const png = await capturePNGNoUI();

    // récupérer liste des plans existants
    const plans = JSON.parse(localStorage.getItem(PLANS_KEY) || "[]");

    // ajouter le nouveau plan
    plans.push({
      name,                   // nom du plan
      creator,                // auteur
      timestamp: Date.now(),  // date d'enregistrement
      img: png,               // image preview
      center: map.getCenter(),// centre actuel de la map
      zoom: map.getZoom(),    // zoom actuel
      strokes                 // tous les traits dessinés
    });

    // sauvegarder la liste dans localStorage
    localStorage.setItem(PLANS_KEY, JSON.stringify(plans));

    // message succès
    alert("✅ Enregistré ! Va sur Plans.");
  });

  setTool("brush");

}); // fin DOMContentLoaded
