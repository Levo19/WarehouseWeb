// ============================================================
// WarehouseWeb — Google Apps Script Backend v2.0
// Tablas requeridas en Google Sheets (compartidas con MosExpress):
//   PRODUCTO_BASE (+ columna Stock_Almacen)
//   PRESENTACIONES, EQUIVALENCIAS
//   Usuarios, Proveedores
//   Guias, GuiaDetalle
//   Preingresos, Envasados, AjustesProductos
// Propiedades del script: PRINTNODE_API_KEY
// ============================================================

function doGet(e) {
  var accion = e.parameter.accion;
  if (accion === 'catalogo')    return descargarCatalogo();
  if (accion === 'login')       return verificarLogin(e.parameter.u, e.parameter.c);
  if (accion === 'guias')       return listarGuias(e.parameter);
  if (accion === 'proveedores') return listarProveedores();
  if (accion === 'preingresos') return listarPreingresos();
  if (accion === 'dashboard')   return obtenerDashboard();
  return resp({ status: 'error', mensaje: 'Accion no valida: ' + accion });
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.accion === 'despacho')         return procesarDespacho(data);
    if (data.accion === 'ingreso')          return procesarIngreso(data);
    if (data.accion === 'envasado')         return procesarEnvasado(data);
    if (data.accion === 'preingreso')       return crearPreingreso(data);
    if (data.accion === 'actualizar_stock') return actualizarStockManual(data);
    if (data.accion === 'imprimir')         return procesarImpresion(data);
    return resp({ status: 'error', mensaje: 'Accion desconocida: ' + data.accion });
  } catch (err) {
    return resp({ status: 'error', mensaje: err.toString() });
  }
}

// ─── CATALOGO ────────────────────────────────────────────────

function descargarCatalogo() {
  var ss      = SpreadsheetApp.getActiveSpreadsheet();
  var sheets  = ['PRODUCTO_BASE', 'PRESENTACIONES', 'EQUIVALENCIAS'];
  var catalogo = {};
  sheets.forEach(function(name) {
    var sh = ss.getSheetByName(name);
    catalogo[name] = sh ? getJSON(sh) : [];
  });
  return resp({ status: 'success', data: catalogo });
}

// ─── LOGIN ───────────────────────────────────────────────────

function verificarLogin(u, c) {
  if (!u || !c) return resp({ status: 'error', mensaje: 'Credenciales incompletas' });
  var ss   = SpreadsheetApp.getActiveSpreadsheet();
  var sh   = ss.getSheetByName('Usuarios');
  if (!sh) return resp({ status: 'error', mensaje: 'Tabla Usuarios no encontrada' });
  var rows = getJSON(sh);
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row.usuario) === String(u) && String(row.clave) === String(c)) {
      var activo = row.activo;
      if (activo === false || activo === 0 || activo === 'false' || activo === '0')
        return resp({ status: 'error', mensaje: 'Usuario inactivo' });
      return resp({
        status: 'success',
        usuario: {
          usuario:  row.usuario,
          nombre:   ((row.nombres || '') + ' ' + (row.apellido || '')).trim() || String(row.usuario),
          modulos:  row.modulos || 'DASHBOARD,INGRESOS,DESPACHOS,HISTORIAL,ENVASADOR,HERRAMIENTAS'
        }
      });
    }
  }
  return resp({ status: 'error', mensaje: 'Usuario o clave incorrectos' });
}

// ─── GUIAS (HISTORIAL) ───────────────────────────────────────

function listarGuias(params) {
  var ss        = SpreadsheetApp.getActiveSpreadsheet();
  var shGuias   = ss.getSheetByName('Guias');
  var shDetalle = ss.getSheetByName('GuiaDetalle');
  var shPres    = ss.getSheetByName('PRESENTACIONES');
  var shBase    = ss.getSheetByName('PRODUCTO_BASE');

  if (!shGuias) return resp({ status: 'success', guias: [] });

  // Construir mapas de lookup en memoria (una sola lectura)
  var presMap = {};
  var baseMap = {};
  if (shPres) getJSON(shPres).forEach(function(p) { presMap[String(p.Cod_Barras)] = p; });
  if (shBase) getJSON(shBase).forEach(function(b) { baseMap[String(b.SKU_Base)]   = String(b.Nombre || ''); });

  // Mapa detalle por idGuia
  var detalleMap = {};
  if (shDetalle) {
    getJSON(shDetalle).forEach(function(d) {
      var key  = String(d.idGuia);
      var pres = presMap[String(d.codigoProducto)] || {};
      var nombre = pres.SKU_Base ? (baseMap[String(pres.SKU_Base)] || String(d.codigoProducto)) : String(d.codigoProducto);
      if (!detalleMap[key]) detalleMap[key] = [];
      detalleMap[key].push({
        codBarras: String(d.codigoProducto),
        nombre:    nombre,
        empaque:   String(pres.Empaque || ''),
        cantidad:  d.cantidad
      });
    });
  }

  var tipo  = params && params.tipo  ? String(params.tipo)  : '';
  var limit = params && params.limit ? parseInt(params.limit) : 60;

  var guias = getJSON(shGuias);
  if (tipo && tipo !== 'TODOS') guias = guias.filter(function(g) { return String(g.tipo) === tipo; });
  guias = guias.reverse().slice(0, limit);

  return resp({
    status: 'success',
    guias: guias.map(function(g) {
      var fecha = g.fecha instanceof Date ? g.fecha.toISOString() : String(g.fecha);
      return {
        idGuia:     String(g.idGuia     || ''),
        tipo:       String(g.tipo       || ''),
        fecha:      fecha,
        usuario:    String(g.usuario    || ''),
        proveedor:  String(g.proveedor  || ''),
        comentario: String(g.comentario || ''),
        estado:     String(g.estado     || ''),
        items:      detalleMap[String(g.idGuia)] || []
      };
    })
  });
}

// ─── PROVEEDORES ─────────────────────────────────────────────

function listarProveedores() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('Proveedores');
  if (!sh) return resp({ status: 'success', proveedores: [] });
  return resp({ status: 'success', proveedores: getJSON(sh) });
}

// ─── PREINGRESOS ─────────────────────────────────────────────

function listarPreingresos() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('Preingresos');
  if (!sh) return resp({ status: 'success', preingresos: [] });
  var rows = getJSON(sh).filter(function(r) {
    var estado = String(r.estado || r.Estado || '').toUpperCase();
    return estado !== 'COMPLETADO' && estado !== 'ANULADO';
  });
  return resp({ status: 'success', preingresos: rows.reverse() });
}

function crearPreingreso(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('Preingresos');
  if (!sh) return resp({ status: 'error', mensaje: 'Tabla Preingresos no encontrada' });
  var fecha = new Date();
  var id    = 'PRE-' + fecha.getTime();
  // Columnas asumidas: idPreingreso, Proveedor, Fecha, Estado, Comentario, usuario
  sh.appendRow([id, data.proveedor || '', fecha, 'PENDIENTE', data.comentario || '', data.usuario || '']);
  return resp({ status: 'success', idPreingreso: id, mensaje: 'Preingreso creado' });
}

// ─── INGRESO (SALIDA desde proveedor → stock +) ──────────────

function procesarIngreso(data) {
  var ss        = SpreadsheetApp.getActiveSpreadsheet();
  var shGuias   = ss.getSheetByName('Guias');
  var shDetalle = ss.getSheetByName('GuiaDetalle');
  var shProductos = ss.getSheetByName('PRODUCTO_BASE');
  var shPres    = ss.getSheetByName('PRESENTACIONES');

  if (!shGuias || !shDetalle)
    return resp({ status: 'error', mensaje: 'Tablas Guias/GuiaDetalle no encontradas' });

  var fecha  = new Date();
  var idGuia = 'GI-' + fecha.getTime();

  // Cabecera de guia: idGuia, tipo, fecha, usuario, proveedor, comentario, estado, idPreingreso, foto
  shGuias.appendRow([
    idGuia, 'INGRESO', fecha,
    data.usuario   || '',
    data.proveedor || '',
    data.comentario || '',
    'COMPLETADO',
    data.idPreingreso || '',
    ''
  ]);

  var presentaciones = shPres ? getJSON(shPres) : [];
  var stockUpdates   = {};

  (data.items || []).forEach(function(item, idx) {
    var idDetalle = 'D-' + fecha.getTime() + '-' + idx;
    shDetalle.appendRow([idDetalle, idGuia, item.codBarras, item.cantidad, item.vencimiento || '']);
    var pres = findFirst(presentaciones, function(p) { return String(p.Cod_Barras) === String(item.codBarras); });
    if (pres) {
      var sku = String(pres.SKU_Base);
      stockUpdates[sku] = (stockUpdates[sku] || 0) + (item.cantidad * (parseFloat(pres.Factor) || 1));
    }
  });

  if (shProductos) aplicarUpdatesStock(shProductos, stockUpdates);

  // Marcar preingreso como completado si aplica
  if (data.idPreingreso) {
    var shPre = ss.getSheetByName('Preingresos');
    if (shPre) {
      var preData    = shPre.getDataRange().getValues();
      var preHeaders = preData[0].map(String);
      var idCol      = preHeaders.indexOf('idPreingreso');
      var estadoCol  = preHeaders.indexOf('estado');
      if (idCol !== -1 && estadoCol !== -1) {
        for (var i = 1; i < preData.length; i++) {
          if (String(preData[i][idCol]) === String(data.idPreingreso)) {
            shPre.getRange(i + 1, estadoCol + 1).setValue('COMPLETADO');
            break;
          }
        }
      }
    }
  }

  return resp({ status: 'success', idGuia: idGuia, mensaje: 'Ingreso registrado' });
}

// ─── DESPACHO (Guia SALIDA → stock -) ────────────────────────

function procesarDespacho(data) {
  var ss        = SpreadsheetApp.getActiveSpreadsheet();
  var shGuias   = ss.getSheetByName('Guias');
  var shDetalle = ss.getSheetByName('GuiaDetalle');
  var shProductos = ss.getSheetByName('PRODUCTO_BASE');
  var shPres    = ss.getSheetByName('PRESENTACIONES');

  if (!shGuias || !shDetalle)
    return resp({ status: 'error', mensaje: 'Tablas Guias/GuiaDetalle no encontradas' });

  var fecha  = new Date();
  var idGuia = 'GS-' + fecha.getTime();

  shGuias.appendRow([idGuia, 'SALIDA', fecha, data.usuario || '', '', data.comentario || '', 'COMPLETADO', '', '']);

  var presentaciones = shPres ? getJSON(shPres) : [];
  var stockUpdates   = {};

  (data.items || []).forEach(function(item, idx) {
    var idDetalle = 'D-' + fecha.getTime() + '-' + idx;
    shDetalle.appendRow([idDetalle, idGuia, item.codBarras, item.cantidad, '']);
    var pres = findFirst(presentaciones, function(p) { return String(p.Cod_Barras) === String(item.codBarras); });
    if (pres) {
      var sku = String(pres.SKU_Base);
      stockUpdates[sku] = (stockUpdates[sku] || 0) - (item.cantidad * (parseFloat(pres.Factor) || 1));
    }
  });

  if (shProductos) aplicarUpdatesStock(shProductos, stockUpdates);

  return resp({ status: 'success', idGuia: idGuia, mensaje: 'Despacho registrado' });
}

// ─── ENVASADO (INGRESO producto terminado + SALIDA materia prima) ──

function procesarEnvasado(data) {
  var ss        = SpreadsheetApp.getActiveSpreadsheet();
  var shGuias   = ss.getSheetByName('Guias');
  var shDetalle = ss.getSheetByName('GuiaDetalle');
  var shEnvasados = ss.getSheetByName('Envasados');
  var shProductos = ss.getSheetByName('PRODUCTO_BASE');
  var shPres    = ss.getSheetByName('PRESENTACIONES');

  if (!shGuias || !shDetalle)
    return resp({ status: 'error', mensaje: 'Tablas Guias/GuiaDetalle no encontradas' });

  var fecha          = new Date();
  var ts             = fecha.getTime();
  var presentaciones = shPres ? getJSON(shPres) : [];
  var stockUpdates   = {};

  // INGRESO producto terminado
  var idIngreso = 'GI-' + ts;
  shGuias.appendRow([idIngreso, 'INGRESO', fecha, data.usuario || '', '', 'Envasado', 'COMPLETADO', '', '']);
  shDetalle.appendRow(['D-' + ts + '-pt', idIngreso, data.productoTerminado.codBarras, data.productoTerminado.cantidad, '']);

  var presTerminado = findFirst(presentaciones, function(p) { return String(p.Cod_Barras) === String(data.productoTerminado.codBarras); });
  if (presTerminado) {
    var sku = String(presTerminado.SKU_Base);
    stockUpdates[sku] = (stockUpdates[sku] || 0) + (data.productoTerminado.cantidad * (parseFloat(presTerminado.Factor) || 1));
  }

  // SALIDA materias primas
  var mps = data.materiasPrimas || [];
  if (mps.length > 0) {
    var idSalida = 'GS-' + (ts + 1);
    shGuias.appendRow([idSalida, 'SALIDA', fecha, data.usuario || '', '', 'Envasado - MP', 'COMPLETADO', '', '']);
    mps.forEach(function(mp, idx) {
      shDetalle.appendRow(['D-' + ts + '-mp' + idx, idSalida, mp.codBarras, mp.cantidad, '']);
      var presMp = findFirst(presentaciones, function(p) { return String(p.Cod_Barras) === String(mp.codBarras); });
      if (presMp) {
        var skuMp = String(presMp.SKU_Base);
        stockUpdates[skuMp] = (stockUpdates[skuMp] || 0) - (mp.cantidad * (parseFloat(presMp.Factor) || 1));
      }
    });
  }

  if (shProductos) aplicarUpdatesStock(shProductos, stockUpdates);

  if (shEnvasados) {
    shEnvasados.appendRow([ts, fecha, data.usuario || '', data.productoTerminado.codBarras,
      data.productoTerminado.cantidad, JSON.stringify(mps)]);
  }

  return resp({ status: 'success', idIngreso: idIngreso, mensaje: 'Envasado registrado' });
}

// ─── AJUSTE MANUAL DE STOCK ───────────────────────────────────

function actualizarStockManual(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('PRODUCTO_BASE');
  if (!sh) return resp({ status: 'error', mensaje: 'PRODUCTO_BASE no encontrada' });
  var updates = {};
  updates[data.skuBase] = data.delta;
  aplicarUpdatesStock(sh, updates);
  return resp({ status: 'success' });
}

// ─── DASHBOARD ───────────────────────────────────────────────

function obtenerDashboard() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('PRODUCTO_BASE');
  if (!sh) return resp({ status: 'success', alertas: [] });
  var alertas = getJSON(sh)
    .filter(function(p) {
      var s = (p.Stock_Almacen !== undefined && p.Stock_Almacen !== '') ? (parseFloat(p.Stock_Almacen) || 0) : null;
      return s !== null && s <= 10;
    })
    .map(function(p) {
      return { sku: p.SKU_Base, nombre: p.Nombre, stock: parseFloat(p.Stock_Almacen) || 0, tipo: (parseFloat(p.Stock_Almacen) || 0) === 0 ? 'AGOTADO' : 'BAJO' };
    })
    .sort(function(a, b) { return a.stock - b.stock; });
  return resp({ status: 'success', alertas: alertas });
}

// ─── PRINTNODE PROXY ─────────────────────────────────────────

function procesarImpresion(data) {
  var key = PropertiesService.getScriptProperties().getProperty('PRINTNODE_API_KEY');
  if (!key)             return resp({ status: 'error', mensaje: 'PRINTNODE_API_KEY no configurada en Propiedades del script' });
  if (!data.printerId)  return resp({ status: 'error', mensaje: 'Falta printerId' });
  if (!data.content)    return resp({ status: 'error', mensaje: 'Falta content' });

  var options = {
    method: 'post',
    headers: { 'Authorization': 'Basic ' + Utilities.base64Encode(key + ':') },
    contentType: 'application/json',
    payload: JSON.stringify({
      printerId:   parseInt(data.printerId, 10),
      title:       data.title || 'WarehouseWeb',
      contentType: 'raw_base64',
      content:     data.content
    }),
    muteHttpExceptions: true
  };

  try {
    var r    = UrlFetchApp.fetch('https://api.printnode.com/printjobs', options);
    var code = r.getResponseCode();
    if (code !== 201) return resp({ status: 'error', mensaje: 'PrintNode respondio ' + code + ': ' + r.getContentText() });
    return resp({ status: 'success', printJobId: r.getContentText() });
  } catch(err) {
    return resp({ status: 'error', mensaje: 'Error PrintNode: ' + err.toString() });
  }
}

// ─── HELPERS ─────────────────────────────────────────────────

// Lee PRODUCTO_BASE UNA SOLA VEZ y aplica todos los deltas de stock en batch
function aplicarUpdatesStock(sh, updates) {
  var skus = Object.keys(updates);
  if (!skus.length) return;

  var data     = sh.getDataRange().getValues();
  var headers  = data[0].map(String);
  var skuCol   = headers.indexOf('SKU_Base');
  var stockCol = headers.indexOf('Stock_Almacen');

  if (stockCol === -1) {
    stockCol = headers.length;
    sh.getRange(1, stockCol + 1).setValue('Stock_Almacen');
  }

  var remaining = skus.slice(); // copia para saber cuándo terminar early
  for (var i = 1; i < data.length && remaining.length > 0; i++) {
    var sku = String(data[i][skuCol]);
    if (sku in updates) {
      var current  = parseFloat(data[i][stockCol]) || 0;
      var newStock = Math.max(0, current + updates[sku]);
      sh.getRange(i + 1, stockCol + 1).setValue(newStock);
      remaining.splice(remaining.indexOf(sku), 1);
    }
  }
}

function getJSON(sheet) {
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  var headers = data[0];
  var result  = [];
  for (var i = 1; i < data.length; i++) {
    var row = {};
    var empty = true;
    for (var j = 0; j < headers.length; j++) {
      row[headers[j]] = data[i][j];
      if (data[i][j] !== '' && data[i][j] !== null) empty = false;
    }
    if (!empty) result.push(row);
  }
  return result;
}

function findFirst(arr, fn) {
  for (var i = 0; i < arr.length; i++) { if (fn(arr[i])) return arr[i]; }
  return null;
}

function resp(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
