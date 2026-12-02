"use strict";

(() => {
  const gravity = 9.81;
  const maxAngle = 90;
  const boardLengthMeters = 5;
  const blockSize = 58;
  const edgeClearance = blockSize / 2 + 2;
  const $ = (id) => document.getElementById(id);
  const inputs = {
    mass: $("mass"),
    angleNumber: $("angleNumber"),
    staticFriction: $("staticFriction"),
    kineticFriction: $("kineticFriction")
  };
  const canvas = $("scene");
  const ctx = canvas.getContext("2d");
  const state = { running: false, moving: false, dragging: false, atEnd: false, distance: 0, velocity: 0, elapsed: 0, lastFrame: null, appearance: "brownie", board: "wood" };
  const presets = {
    wood: { staticFriction: 0.6, kineticFriction: 0.4 },
    ice: { staticFriction: 0.1, kineticFriction: 0.03 },
    rubber: { staticFriction: 1.05, kineticFriction: 0.75 }
  };
  const boardMaterials = [
    { name: "Lód", colors: ["#b7efff", "#448cab"], edge: "#d8f8ff", texture: "rgba(255,255,255,.72)", pattern: "ice" },
    { name: "Tworzywo", colors: ["#52c9b0", "#267d78"], edge: "#a7eee1", texture: "rgba(255,255,255,.4)", pattern: "plastic" },
    { name: "Drewno", colors: ["#ddb37c", "#9a633a"], edge: "#f0d7b5", texture: "rgba(79,45,19,.4)", pattern: "wood" },
    { name: "Kamień", colors: ["#adb7c5", "#697688"], edge: "#dce2ea", texture: "rgba(245,248,255,.48)", pattern: "stone" },
    { name: "Guma", colors: ["#505d73", "#252c3b"], edge: "#8492a8", texture: "rgba(229,237,250,.38)", pattern: "rubber" },
    { name: "Papier ścierny", colors: ["#d9854e", "#894329"], edge: "#f0b78c", texture: "rgba(75,35,18,.5)", pattern: "rough" }
  ];
  const appearances = {
    cheese: { label: "Ser", description: "kawałkiem sera", mass: 0.8, staticBonus: 0.15, kineticBonus: 0.08 },
    block: { label: "Czarny blok", description: "zwykłym czarnym blokiem", mass: 12, staticBonus: 0.8, kineticBonus: 0.65 },
    brownie: { label: "Brownie", description: "kawałkiem brownie", mass: 3, staticBonus: 0.5, kineticBonus: 0.5 },
    pizza: { label: "Pizza", description: "kawałkiem pizzy", mass: 5, staticBonus: 0.35, kineticBonus: 0.25 }
  };

  const number = (value, digits = 2) => value.toLocaleString("pl-PL", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
  const getBoardMaterial = (staticFriction, boardKey = null) => {
    if (boardKey) {
      const patterns = { wood: "wood", ice: "ice", rubber: "rubber" };
      return boardMaterials.find((material) => material.pattern === patterns[boardKey]) || boardMaterials[0];
    }
    const index = Math.min(boardMaterials.length - 1, Math.floor((staticFriction + 1e-8) / 0.2));
    return boardMaterials[index];
  };
  const setBlockAppearance = (appearance) => {
    state.appearance = appearance;
    document.querySelectorAll(".appearance-button").forEach((button) => {
      const selected = button.dataset.appearance === appearance;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    const preposition = appearance === "block" ? "ze" : "z";
    $("scene").setAttribute("aria-label", `Deska ${preposition} ${appearances[appearance].description}. Przeciągnij jej uniesiony koniec, aby zmienić kąt.`);
    drawScene();
  };
  const applySelectedMaterials = () => {
    const board = presets[state.board];
    const block = appearances[state.appearance];
    const staticFriction = Math.min(2, board.staticFriction + block.staticBonus);
    const kineticFriction = Math.min(2, board.kineticFriction + block.kineticBonus);
    inputs.staticFriction.value = staticFriction.toFixed(2);
    inputs.kineticFriction.value = Math.min(kineticFriction, staticFriction - 0.01).toFixed(2);
    inputs.mass.value = String(block.mass);
    updateMaterialTooltips();
  };
  const updateMaterialTooltips = () => {
    document.querySelectorAll(".preset-button").forEach((button) => {
      const board = presets[button.dataset.preset];
      const block = appearances[state.appearance];
      const staticFriction = Math.min(2, board.staticFriction + block.staticBonus);
      const kineticFriction = Math.min(staticFriction - 0.01, board.kineticFriction + block.kineticBonus);
      const tooltip = `${board === presets[state.board] ? "Wybrano: " : ""}${button.textContent.trim()} — μs ${staticFriction.toFixed(2).replace(".", ",")}, μk ${Math.max(0, kineticFriction).toFixed(2).replace(".", ",")}`;
      button.dataset.tooltip = tooltip;
      button.title = tooltip;
    });
    document.querySelectorAll(".appearance-button").forEach((button) => {
      const block = appearances[button.dataset.appearance];
      const board = presets[state.board];
      const staticFriction = Math.min(2, board.staticFriction + block.staticBonus);
      const kineticFriction = Math.min(staticFriction - 0.01, board.kineticFriction + block.kineticBonus);
      const tooltip = `${block.label}: ${number(block.mass, 1)} kg · μs ${staticFriction.toFixed(2).replace(".", ",")} · μk ${Math.max(0, kineticFriction).toFixed(2).replace(".", ",")} (dodaje +${block.staticBonus.toFixed(2).replace(".", ",")} / +${block.kineticBonus.toFixed(2).replace(".", ",")})`;
      button.dataset.tooltip = tooltip;
      button.title = tooltip;
    });
  };
  const readParameters = () => ({
    mass: Number(inputs.mass.value),
    angle: Math.min(maxAngle, Math.max(0, Number(inputs.angleNumber.value) || 0)),
    staticFriction: Number(inputs.staticFriction.value),
    kineticFriction: Number(inputs.kineticFriction.value)
  });
  const compute = ({ mass, angle, staticFriction, kineticFriction }) => {
    const radians = angle * Math.PI / 180;
    const weight = mass * gravity;
    const normal = weight * Math.cos(radians);
    const parallel = weight * Math.sin(radians);
    const staticMax = staticFriction * normal;
    const kinetic = kineticFriction * normal;
    const canHold = parallel <= staticMax + 1e-10;
    const acceleration = canHold ? 0 : gravity * (Math.sin(radians) - kineticFriction * Math.cos(radians));
    return { weight, normal, parallel, staticMax, kinetic, canHold, acceleration };
  };
  const getBoardGeometry = (width, height, angle) => {
    const length = Math.min(width * 0.78, height * 0.78 / Math.sin(Math.PI / 3));
    const baseX = width / 2 - length * 0.375;
    const baseY = height * 0.90;
    return {
      length,
      baseX,
      baseY,
      topX: baseX + length * Math.cos(angle),
      topY: baseY - length * Math.sin(angle)
    };
  };
  const getTravelLimit = (width, height) => {
    const length = getBoardGeometry(width, height, 0).length;
    return boardLengthMeters * Math.max(0, length - 2 * edgeClearance) / length;
  };

  function setRangeProgress(input) {
    const minimum = Number(input.min);
    const maximum = Number(input.max);
    const progress = maximum <= minimum ? 0 : ((Number(input.value) - minimum) / (maximum - minimum)) * 100;
    input.style.setProperty("--progress", `${progress}%`);
  }

  function constrainKineticFriction() {
    const staticFriction = Number(inputs.staticFriction.value);
    const step = Number(inputs.kineticFriction.step);
    const maxKinetic = Math.max(0, (Math.floor((staticFriction + 1e-8) / step) - 1) * step);
    if (Number(inputs.kineticFriction.value) > maxKinetic) {
      inputs.kineticFriction.value = maxKinetic.toFixed(2);
    }
    $("kineticMaxLabel").textContent = number(maxKinetic);
  }

  function setMotionStatus(text, moving) {
    $("statusText").textContent = text;
    $("motionStatus").classList.toggle("is-moving", moving);
  }

  function renderCalculations() {
    constrainKineticFriction();
    const params = readParameters();
    const result = compute(params);
    $("massValue").innerHTML = `${number(params.mass, 1)} <small>kg</small>`;
    $("staticValue").textContent = number(params.staticFriction);
    $("kineticValue").textContent = number(params.kineticFriction);
    $("sceneAngle").textContent = `${number(params.angle, Number.isInteger(params.angle) ? 0 : 1)}°`;
    $("sceneMass").textContent = `${number(params.mass, 1)} kg`;
    $("boardMaterial").textContent = getBoardMaterial(params.staticFriction, state.board).name;
    const criticalAngle = Math.atan(params.staticFriction) * 180 / Math.PI;
    const firstMovingAngle = Math.min(maxAngle, (Math.floor(criticalAngle * 10 + 1e-8) + 1) / 10);
    $("criticalAngleValue").textContent = `${number(firstMovingAngle, 1)}°`;
    $("criticalAngleNote").innerHTML = `Granica: arctan(μ<sub>s</sub>) = ${number(criticalAngle)}°`;
    $("weightResult").innerHTML = `${number(result.weight)} <small>N</small>`;
    $("normalResult").innerHTML = `${number(result.normal)} <small>N</small>`;
    $("parallelResult").innerHTML = `${number(result.parallel)} <small>N</small>`;
    $("staticResult").innerHTML = `${number(result.staticMax)} <small>N</small>`;
    $("kineticResult").innerHTML = `${number(result.kinetic)} <small>N</small>`;

    const isCurrentlySliding = state.moving && state.velocity > 0;
    const banner = $("resultBanner");
    banner.classList.toggle("is-sliding", !result.canHold);
    if (state.atEnd) {
      banner.classList.add("is-sliding");
      $("resultIcon").textContent = "■";
      $("resultTitle").textContent = "Klocek zatrzymał się na końcu deski";
      $("resultDescription").textContent = "Dotarł do dolnej krawędzi równi.";
      $("resultTag").textContent = "KONIEC DESKI";
      $("accelerationResult").innerHTML = `0,00 <small>m/s²</small>`;
      $("accelerationNote").textContent = "zatrzymanie na przeszkodzie";
      setMotionStatus("Koniec deski", false);
    } else if (result.canHold) {
      $("resultIcon").textContent = "Ⅱ";
      $("resultTitle").textContent = "Klocek pozostaje w spoczynku";
      $("resultDescription").textContent = "Tarcie statyczne równoważy siłę zsuwającą.";
      $("resultTag").textContent = "RÓWNOWAGA";
      $("accelerationResult").innerHTML = `0,00 <small>m/s²</small>`;
      $("accelerationNote").textContent = "siły się równoważą";
      if (!isCurrentlySliding) setMotionStatus("W spoczynku", false);
    } else {
      $("resultIcon").textContent = "↘";
      $("resultTitle").textContent = "Klocek zsuwa się po równi";
      $("resultDescription").textContent = `Siła zsuwająca przewyższa tarcie statyczne o ${number(result.parallel - result.staticMax)} N.`;
      $("resultTag").textContent = "RUCH";
      $("accelerationResult").innerHTML = `${number(result.acceleration)} <small>m/s²</small>`;
      $("accelerationNote").textContent = result.acceleration >= 0 ? "przyspiesza w dół równi" : "opóźnia się podczas ruchu w dół";
      if (!isCurrentlySliding && !state.running) setMotionStatus("Gotowy do ruchu", false);
    }

    if (state.moving && !result.canHold && state.velocity > 0) {
      $("accelerationResult").innerHTML = `${number(result.acceleration)} <small>m/s²</small>`;
      $("accelerationNote").textContent = result.acceleration >= 0 ? "przyspiesza w dół równi" : "opóźnia się podczas ruchu w dół";
    }
    if (state.moving && result.canHold && state.velocity > 0) {
      $("resultTitle").textContent = "Klocek jest w ruchu";
      $("resultDescription").textContent = "Zmiana kąta nie zatrzymuje klocka — działa tarcie kinetyczne.";
      $("resultTag").textContent = "RUCH";
      banner.classList.add("is-sliding");
      $("accelerationResult").innerHTML = `${number(gravity * (Math.sin(params.angle * Math.PI / 180) - params.kineticFriction * Math.cos(params.angle * Math.PI / 180)))} <small>m/s²</small>`;
    }
    $("velocityReadout").innerHTML = `${number(state.velocity)} <small>m/s</small>`;
    $("distanceReadout").innerHTML = `${number(state.distance)} <small>m</small>`;
    $("timeReadout").innerHTML = `${number(state.elapsed)} <small>s</small>`;
    document.querySelectorAll('input[type="range"]').forEach(setRangeProgress);
    drawScene();
  }

  function drawArrow(x1, y1, x2, y2, color, label, labelOffsetX = 9, labelOffsetY = -7, emphasized = false) {
    ctx.save();
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = emphasized ? 12 : 9;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = emphasized ? 4 : 2.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
    ctx.font = emphasized ? "800 14px 'DM Sans', sans-serif" : "700 12px 'DM Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const labelX = x2 + labelOffsetX;
    const labelY = y2 + labelOffsetY;
    if (emphasized) {
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(10,18,32,.94)";
      ctx.beginPath();
      ctx.roundRect(labelX - 5, labelY - 10, labelWidth + 10, 20, 5);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fillText(label, labelX, labelY);
    ctx.restore();
  }

  function drawBlockAppearance(centerX, centerY, angle) {
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(-angle);
    ctx.shadowColor = "rgba(0,0,0,.32)";
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 4;

    if (state.appearance === "cheese") {
      const gradient = ctx.createLinearGradient(-blockSize / 2, -blockSize / 2, blockSize / 2, blockSize / 2);
      gradient.addColorStop(0, "#ffe98a");
      gradient.addColorStop(1, "#e29c24");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.roundRect(-blockSize * 0.43, -blockSize * 0.43, blockSize * 0.86, blockSize * 0.93, 7);
      ctx.fill();
      ctx.shadowColor = "transparent";
      for (const [x, y, radius] of [[-12, -12, 4], [3, -15, 3], [13, -5, 4], [-7, 3, 3], [8, 11, 4], [-15, 14, 2.5]]) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = "#b87517";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x - 0.8, y - 1, radius * 0.58, 0, Math.PI * 2);
        ctx.fillStyle = "#f4c64e";
        ctx.fill();
      }
      ctx.strokeStyle = "#fff0a8";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-blockSize * 0.43, -blockSize * 0.43, blockSize * 0.86, blockSize * 0.93, 7);
      ctx.stroke();
    } else if (state.appearance === "block") {
      const gradient = ctx.createLinearGradient(-blockSize / 2, -blockSize / 2, blockSize / 2, blockSize / 2);
      gradient.addColorStop(0, "#414854");
      gradient.addColorStop(1, "#11151c");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.roundRect(-blockSize * 0.43, -blockSize * 0.43, blockSize * 0.86, blockSize * 0.93, 4);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "#818b9b";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-blockSize * 0.34, -blockSize * 0.34);
      ctx.lineTo(blockSize * 0.3, -blockSize * 0.34);
      ctx.stroke();
    } else if (state.appearance === "pizza") {
      const pizzaPath = () => {
        ctx.beginPath();
        ctx.rect(-blockSize * 0.44, -blockSize * 0.45, blockSize * 0.88, blockSize * 0.95);
      };
      const gradient = ctx.createLinearGradient(-blockSize / 2, -blockSize / 2, blockSize / 2, blockSize / 2);
      gradient.addColorStop(0, "#edbd67");
      gradient.addColorStop(1, "#a95b30");
      ctx.fillStyle = gradient;
      pizzaPath();
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.fillStyle = "#b93f2c";
      ctx.fillRect(-blockSize * 0.36, -blockSize * 0.37, blockSize * 0.72, blockSize * 0.72);
      ctx.fillStyle = "#f4c74e";
      ctx.fillRect(-blockSize * 0.31, -blockSize * 0.32, blockSize * 0.62, blockSize * 0.62);
      for (const [x, y] of [[-13, -12], [1, -14], [13, -5], [-8, 1], [8, 8], [-14, 13]]) {
        ctx.beginPath();
        ctx.arc(x, y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = "#b93c32";
        ctx.fill();
        ctx.strokeStyle = "#f7de8a";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      for (const [x, y] of [[-4, -5], [16, 2], [-3, 12], [5, -12], [-17, -2]]) {
        ctx.beginPath();
        ctx.ellipse(x, y, 1.2, 2.5, 0.5, 0, Math.PI * 2);
        ctx.fillStyle = "#4b8b45";
        ctx.fill();
      }
      ctx.fillStyle = "#a4512e";
      ctx.fillRect(-blockSize * 0.44, blockSize * 0.37, blockSize * 0.88, blockSize * 0.13);
      ctx.strokeStyle = "#ffe09a";
      ctx.lineWidth = 1.5;
      pizzaPath();
      ctx.stroke();
    } else {
      const browniePath = () => {
        ctx.beginPath();
        ctx.rect(-blockSize * 0.44, -blockSize * 0.45, blockSize * 0.88, blockSize * 0.95);
      };
      const brownieGradient = ctx.createLinearGradient(-blockSize / 2, -blockSize / 2, blockSize / 2, blockSize / 2);
      brownieGradient.addColorStop(0, "#74432c");
      brownieGradient.addColorStop(0.5, "#52281c");
      brownieGradient.addColorStop(1, "#321712");
      ctx.fillStyle = brownieGradient;
      browniePath();
      ctx.fill();
      ctx.shadowColor = "transparent";
      const surfaceGradient = ctx.createLinearGradient(-blockSize * 0.35, -blockSize * 0.35, blockSize * 0.35, blockSize * 0.35);
      surfaceGradient.addColorStop(0, "#8b5032");
      surfaceGradient.addColorStop(1, "#4a2118");
      ctx.fillStyle = surfaceGradient;
      ctx.fillRect(-blockSize * 0.36, -blockSize * 0.36, blockSize * 0.72, blockSize * 0.72);
      ctx.strokeStyle = "#b17a50";
      ctx.lineWidth = 1;
      ctx.strokeRect(-blockSize * 0.36, -blockSize * 0.36, blockSize * 0.72, blockSize * 0.72);
      for (const [x, y, width, height] of [[-14, -12, 8, 6], [1, -16, 7, 5], [11, -2, 8, 7], [-8, 4, 7, 6], [5, 13, 8, 6], [-17, 15, 5, 4]]) {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, 1.5);
        ctx.fillStyle = "#32130f";
        ctx.fill();
        ctx.strokeStyle = "rgba(214,157,107,.62)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 1.5, y + 1.3);
        ctx.lineTo(x + width - 2, y + 1.3);
        ctx.strokeStyle = "rgba(245,207,166,.55)";
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(241,214,186,.72)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-blockSize * 0.25, blockSize * 0.12);
      ctx.quadraticCurveTo(-blockSize * 0.08, -blockSize * 0.03, blockSize * 0.02, blockSize * 0.04);
      ctx.quadraticCurveTo(blockSize * 0.15, blockSize * 0.13, blockSize * 0.28, -blockSize * 0.08);
      ctx.stroke();
      ctx.fillStyle = "#321712";
      ctx.fillRect(-blockSize * 0.44, blockSize * 0.38, blockSize * 0.88, blockSize * 0.12);
      ctx.strokeStyle = "#ba8056";
      ctx.lineWidth = 1.5;
      browniePath();
      ctx.stroke();
      for (const [x, y, radius] of [[-18, -20, 1.3], [-9, -17, 1], [1, -21, 1.2], [11, -18, 1], [19, -10, 1.2], [-20, 2, 1], [-15, 19, 1.1], [18, 14, 1]]) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,230,202,.72)";
        ctx.fill();
      }
    }

    ctx.restore();
  }

  function drawScene() {
    if (!canvas || !ctx) return;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(bounds.width * ratio);
    const height = Math.round(bounds.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const w = bounds.width;
    const h = bounds.height;
    ctx.clearRect(0, 0, w, h);

    const params = readParameters();
    const angle = params.angle * Math.PI / 180;
    const { length, baseX, baseY, topX, topY } = getBoardGeometry(w, h, angle);
    const boardThickness = 18;
    const normalX = Math.sin(angle);
    const normalY = Math.cos(angle);
    const material = getBoardMaterial(params.staticFriction, state.board);
    const angleOriginX = baseX + normalX * boardThickness;
    const angleOriginY = baseY + normalY * boardThickness;

    ctx.strokeStyle = "#e7ebf2";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(20, angleOriginY + 1);
    ctx.lineTo(w - 18, angleOriginY + 1);
    ctx.stroke();

    const traceBoard = () => {
      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.lineTo(topX, topY);
      ctx.lineTo(topX + normalX * boardThickness, topY + normalY * boardThickness);
      ctx.lineTo(baseX + normalX * boardThickness, baseY + normalY * boardThickness);
      ctx.closePath();
    };
    const boardGradient = ctx.createLinearGradient(baseX, baseY, topX + normalX * boardThickness, topY + normalY * boardThickness);
    boardGradient.addColorStop(0, material.colors[0]);
    boardGradient.addColorStop(1, material.colors[1]);
    traceBoard();
    ctx.fillStyle = boardGradient;
    ctx.fill();
    ctx.strokeStyle = material.edge;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.save();
    traceBoard();
    ctx.clip();
    ctx.strokeStyle = material.texture;
    ctx.lineWidth = material.pattern === "ice" ? 2 : 1;
    const textureOffsets = material.pattern === "wood" ? [4, 9, 14] : material.pattern === "rubber" ? [6, 12] : material.pattern === "ice" ? [7] : [5, 14];
    for (const offset of textureOffsets) {
      ctx.beginPath();
      ctx.moveTo(baseX + normalX * offset, baseY + normalY * offset);
      ctx.lineTo(topX + normalX * offset, topY + normalY * offset);
      ctx.stroke();
    }
    if (material.pattern === "stone" || material.pattern === "rough") {
      for (let progress = 0.12; progress < 1; progress += 0.13) {
        for (let offset = 4; offset < boardThickness; offset += 7) {
          const x = baseX + (topX - baseX) * progress + normalX * offset;
          const y = baseY + (topY - baseY) * progress + normalY * offset;
          ctx.beginPath();
          ctx.arc(x, y, material.pattern === "rough" ? 1.5 : 2, 0, Math.PI * 2);
          ctx.fillStyle = material.texture;
          ctx.fill();
        }
      }
    }
    ctx.restore();
    ctx.strokeStyle = material.edge;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(baseX - normalX * 10, baseY - normalY * 10);
    ctx.lineTo(baseX + normalX * boardThickness, baseY + normalY * boardThickness);
    ctx.stroke();
    ctx.fillStyle = "#a8b4c5";
    ctx.beginPath();
    ctx.arc(baseX + normalX * (boardThickness / 2), baseY + normalY * (boardThickness / 2), 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(baseX + normalX * (boardThickness / 2), baseY + normalY * (boardThickness / 2), 2.5, 0, Math.PI * 2);
    ctx.fill();

    const travel = edgeClearance + Math.min(state.distance / boardLengthMeters * length, length - edgeClearance * 2);
    const bx = topX - travel * Math.cos(angle);
    const by = topY + travel * Math.sin(angle);
    const centerX = bx - Math.sin(angle) * (blockSize / 2 + 2);
    const centerY = by - Math.cos(angle) * (blockSize / 2 + 2);
    const forces = compute(params);
    const forceScale = Math.min(1.5, 76 / Math.max(forces.weight, 1));
    const gravityLength = Math.max(36, forces.weight * forceScale);
    if (forces.parallel > 0.3) {
      const parallelLength = Math.max(60, forces.parallel * forceScale);
      drawArrow(centerX, centerY, centerX - parallelLength * Math.cos(angle), centerY + parallelLength * Math.sin(angle), "#e8a05b", "mg sin α", -32, -12);
    }
    const normalLength = Math.max(30, forces.normal * forceScale);
    drawArrow(centerX + 9, centerY, centerX + 9 + normalLength * Math.sin(angle), centerY + normalLength * Math.cos(angle), "#55b7f5", "mg cos α");

    drawBlockAppearance(centerX, centerY, angle);
    drawArrow(centerX, centerY, centerX, centerY + gravityLength, "#ffe86a", "mg", -25, 12, true);

    ctx.beginPath();
    ctx.arc(topX, topY, 11, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(66,104,232,.14)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(topX, topY, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#4268e8";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();

    const angleMark = Math.min(110, length * 0.36);
    const angleBadge = $("angleBadge");
    angleBadge.style.left = `${Math.max(12, angleOriginX - 68)}px`;
    angleBadge.style.top = `${Math.min(h - 42, Math.max(12, angleOriginY - angleMark / 2 - 15))}px`;
    ctx.strokeStyle = "#75eee0";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(angleOriginX, angleOriginY, angleMark, -angle, 0);
    ctx.stroke();
    ctx.fillStyle = "#b5fff6";
    ctx.font = "600 10px 'DM Sans', sans-serif";
    if (angle > 0.01) {
      const labelAngle = -angle / 2;
      const labelRadius = angleMark + 12;
      ctx.fillText("α", angleOriginX + labelRadius * Math.cos(labelAngle), angleOriginY + labelRadius * Math.sin(labelAngle));
    }
  }

  function updatePlayButton() {
    $("playIcon").textContent = state.running ? "Ⅱ" : "▶";
    $("playLabel").textContent = state.atEnd ? "Koniec deski" : state.running ? "Wstrzymaj" : state.distance > 0 ? "Wznów ruch" : "Rozpocznij ruch";
    $("playButton").disabled = state.atEnd;
  }

  function frame(timestamp) {
    if (!state.running) return;
    if (state.lastFrame === null) {
      state.lastFrame = timestamp;
      requestAnimationFrame(frame);
      return;
    }
    const dt = Math.min((timestamp - state.lastFrame) / 1000, 0.05);
    state.lastFrame = timestamp;

    const params = readParameters();
    const result = compute(params);
    if (!state.moving) {
      if (result.canHold) {
        state.running = false;
        state.lastFrame = null;
        updatePlayButton();
        renderCalculations();
        return;
      }
      state.moving = true;
    }

    const radians = params.angle * Math.PI / 180;
    const acceleration = gravity * (Math.sin(radians) - params.kineticFriction * Math.cos(radians));
    const nextVelocity = state.velocity + acceleration * dt;
    const nextDistance = state.distance + Math.max(0, (state.velocity + nextVelocity) / 2 * dt);
    const bounds = canvas.getBoundingClientRect();
    const travelLimit = getTravelLimit(bounds.width, bounds.height);
    if (nextVelocity <= 0) {
      state.velocity = 0;
      state.distance = nextDistance;
      state.elapsed += dt;
      state.moving = false;
      state.running = false;
      setMotionStatus("Zatrzymany", false);
    } else if (nextDistance >= travelLimit) {
      state.distance = travelLimit;
      state.velocity = 0;
      state.elapsed += dt;
      state.moving = false;
      state.running = false;
      state.atEnd = true;
      setMotionStatus("Koniec deski", false);
    } else {
      state.velocity = nextVelocity;
      state.distance = nextDistance;
      state.elapsed += dt;
      setMotionStatus("W ruchu", true);
    }

    updatePlayButton();
    renderCalculations();
    if (state.running) requestAnimationFrame(frame);
  }

  function toggleSimulation() {
    if (state.running) {
      state.running = false;
      state.lastFrame = null;
      updatePlayButton();
      return;
    }
    const result = compute(readParameters());
    if (!state.moving && result.canHold) {
      setMotionStatus("Za mały kąt — klocek nie ruszy", false);
      return;
    }
    state.running = true;
    state.lastFrame = null;
    updatePlayButton();
    requestAnimationFrame(frame);
  }

  function resetSimulation() {
    state.running = false;
    state.moving = false;
    state.atEnd = false;
    state.distance = 0;
    state.velocity = 0;
    state.elapsed = 0;
    state.lastFrame = null;
    updatePlayButton();
    renderCalculations();
  }

  Object.values(inputs).forEach((input) => {
    input.addEventListener("input", () => {
      document.querySelectorAll('input[type="range"]').forEach(setRangeProgress);
      renderCalculations();
    });
  });

  function setAngleFromPointer(event) {
    const rect = canvas.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const bounds = { width: rect.width, height: rect.height };
    const currentAngle = readParameters().angle * Math.PI / 180;
    const geometry = getBoardGeometry(bounds.width, bounds.height, currentAngle);
    const distanceToHandle = Math.hypot(pointerX - geometry.topX, pointerY - geometry.topY);

    if (!state.dragging && distanceToHandle > 24) return false;
    const dx = Math.max(0, pointerX - geometry.baseX);
    const dy = geometry.baseY - pointerY;
    const angle = Math.min(maxAngle, Math.max(0, Math.atan2(dy, Math.max(dx, 1)) * 180 / Math.PI));
    inputs.angleNumber.value = number(angle, 1).replace(",", ".");
    renderCalculations();
    return true;
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!setAngleFromPointer(event)) return;
    state.dragging = true;
    canvas.classList.add("is-dragging");
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (state.dragging) {
      setAngleFromPointer(event);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const params = readParameters();
    const radians = params.angle * Math.PI / 180;
    const geometry = getBoardGeometry(rect.width, rect.height, radians);
    const distance = Math.hypot(event.clientX - rect.left - geometry.topX, event.clientY - rect.top - geometry.topY);
    canvas.style.cursor = distance <= 24 ? "grab" : "default";
  });
  const stopDragging = () => {
    state.dragging = false;
    canvas.classList.remove("is-dragging");
  };
  canvas.addEventListener("pointerup", stopDragging);
  canvas.addEventListener("pointercancel", stopDragging);

  document.querySelectorAll(".preset-button").forEach((button) => {
    button.addEventListener("click", () => {
      state.board = button.dataset.preset;
      applySelectedMaterials();
      document.querySelectorAll(".preset-button").forEach((item) => item.classList.toggle("active", item === button));
      resetSimulation();
    });
  });
  document.querySelectorAll(".appearance-button").forEach((button) => {
    button.addEventListener("click", () => {
      setBlockAppearance(button.dataset.appearance);
      applySelectedMaterials();
      resetSimulation();
    });
  });

  $("playButton").addEventListener("click", toggleSimulation);
  $("resetButton").addEventListener("click", resetSimulation);
  $("criticalAngleButton").addEventListener("click", () => {
    const criticalAngle = Math.atan(readParameters().staticFriction) * 180 / Math.PI;
    const firstMovingAngle = Math.min(maxAngle, (Math.floor(criticalAngle * 10 + 1e-8) + 1) / 10);
    inputs.angleNumber.value = firstMovingAngle.toFixed(1);
    renderCalculations();
  });
  window.addEventListener("resize", drawScene);
  if ("ResizeObserver" in window) new ResizeObserver(drawScene).observe(canvas);

  applySelectedMaterials();
  renderCalculations();
  updatePlayButton();
})();
