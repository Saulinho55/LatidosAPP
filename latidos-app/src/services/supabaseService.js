import { supabase, getAuthRedirectUrl } from '../lib/supabase';

// Coordenada opcional: vacío o no numérico se guarda como null
const toCoord = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Service for direct Supabase CRUD operations.
 * Pure server-side persistence with real-time support.
 */

// Los ids los genera la base de datos (secuencias). Se quita cualquier id que
// venga del formulario para no pisar filas de otros usuarios.
function sinId(payload) {
  const { id: _id, ...rest } = payload;
  return rest;
}

// Mensajes de Supabase Auth en español
function traducirErrorAuth(error, porDefecto) {
  const code = error?.code || '';
  const msg = (error?.message || '').toLowerCase();
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || msg.includes('rate limit') || msg.includes('only request this after')) {
    return 'Hemos enviado demasiados correos seguidos. Espera unos minutos y vuelve a intentarlo.';
  }
  if (code === 'email_address_invalid' || (msg.includes('invalid') && msg.includes('email'))) {
    return 'Ese correo no es válido. Revisa que esté bien escrito.';
  }
  if (code === 'user_already_exists' || code === 'email_exists' || msg.includes('already')) {
    return 'Ya existe una cuenta con ese correo.';
  }
  if (code === 'weak_password') {
    return 'La contraseña es demasiado débil.';
  }
  return error?.message || porDefecto;
}

export const DEFAULT_POPULAR_ROUTES = [
  {
    id: 'pop-1',
    user_id: 0,
    name: 'Ruta Histórica San Gregorio',
    distance: 1.85,
    duration: 1320,
    latidos_earned: 24,
    points: [
      { lat: 28.0048, lon: -15.4158, name: 'Plaza de San Gregorio' },
      { lat: 28.0034, lon: -15.4144, name: 'Calle León y Castillo' },
      { lat: 28.0021, lon: -15.4139, name: 'Calle Inés Chemida' }
    ],
    path: [
      { lat: 28.0048, lon: -15.4158 },
      { lat: 28.0042, lon: -15.4152 },
      { lat: 28.0034, lon: -15.4144 },
      { lat: 28.0028, lon: -15.4140 },
      { lat: 28.0021, lon: -15.4139 }
    ]
  },
  {
    id: 'pop-2',
    user_id: 0,
    name: 'Paseo Parque de San Juan',
    distance: 2.40,
    duration: 1800,
    latidos_earned: 31,
    points: [
      { lat: 28.0055, lon: -15.4162, name: 'Plaza de San Juan' },
      { lat: 28.0038, lon: -15.4148, name: 'Paseo de la Fraternidad' },
      { lat: 28.0015, lon: -15.4130, name: 'Mirador del Valle' }
    ],
    path: [
      { lat: 28.0055, lon: -15.4162 },
      { lat: 28.0048, lon: -15.4158 },
      { lat: 28.0038, lon: -15.4148 },
      { lat: 28.0025, lon: -15.4138 },
      { lat: 28.0015, lon: -15.4130 }
    ]
  }
];

export const supabaseService = {
  // ── Auth & Users ──
  // El inicio de sesión lo hace Supabase Auth: la contraseña nunca se guarda ni
  // se compara en nuestras tablas.
  async login(email, password) {
    const cleanEmail = email.trim().toLowerCase();
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) {
      if (error.code === 'email_not_confirmed' || (error.message || '').toLowerCase().includes('email not confirmed')) {
        const e = new Error('Aún no has confirmado tu correo. Abre el enlace que te enviamos o pide uno nuevo.');
        e.code = 'email_not_confirmed';
        throw e;
      }
      throw new Error('Credenciales incorrectas');
    }
    return this.getMyProfile();
  },

  async signUp(nombre, email, password) {
    const cleanEmail = email.trim().toLowerCase();
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { name: nombre }, emailRedirectTo: getAuthRedirectUrl() }
    });
    if (error) throw new Error(traducirErrorAuth(error, 'No se pudo crear la cuenta'));
    // Con "Confirm email" activo, Supabase no da error si el correo ya existe:
    // devuelve un usuario sin identidades y no envía nada.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Ya existe una cuenta con ese correo. Inicia sesión o pide un nuevo correo de confirmación.');
    }
    if (!data.session) return null; // Falta confirmar el correo
    return this.getMyProfile();
  },

  /** Vuelve a enviar el correo de confirmación de la cuenta. */
  async resendConfirmation(email) {
    const cleanEmail = email.trim().toLowerCase();
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: cleanEmail,
      options: { emailRedirectTo: getAuthRedirectUrl() }
    });
    if (error) throw new Error(traducirErrorAuth(error, 'No se pudo reenviar el correo'));
  },

  async logout() {
    await supabase.auth.signOut();
  },

  /** Perfil (fila de public.users) del usuario con sesión iniciada, o null. */
  async getMyProfile() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return null;
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('auth_id', session.user.id)
      .maybeSingle();
    if (error) throw error;
    return data;
  },

  /**
   * Un admin crea una cuenta nueva desde el panel. La función del servidor
   * admin_crear_usuario la deja con el correo ya confirmado y NO envía ningún
   * correo (así las cuentas de prueba no generan rebotes). Después el admin
   * ajusta rol, comercio y saldo; las reglas de la base de datos lo comprueban.
   */
  async adminCreateUser(userData) {
    const cleanEmail = userData.email.trim().toLowerCase();
    const { data: perfilId, error } = await supabase.rpc('admin_crear_usuario', {
      p_email: cleanEmail,
      p_password: userData.password,
      p_nombre: userData.name
    });
    if (error) {
      if ((error.message || '').includes('admin_crear_usuario')) {
        throw new Error('Falta ejecutar en Supabase la migración 20261208_alta_admin_confirmada.sql.');
      }
      if ((error.message || '').includes('SIN_PERMISO')) {
        throw new Error('Solo un administrador puede crear cuentas.');
      }
      throw new Error(error.message || 'No se pudo crear la cuenta');
    }
    const perfil = { id: perfilId };

    const cambios = {
      name: userData.name,
      role: userData.role || 'user',
      comercio_id: userData.comercio_id ?? null,
      latidos: userData.latidos ?? 0,
      racha: userData.racha ?? 0
    };
    return this.updateUser(perfil.id, cambios);
  },

  async getUserById(id) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    return data;
  },

  async updateUser(id, updates) {
    let cleanUpdates = { ...updates };
    if (cleanUpdates.email) cleanUpdates.email = cleanUpdates.email.trim().toLowerCase();
    if (cleanUpdates.comercio_id !== undefined) {
      cleanUpdates.comercio_id = cleanUpdates.comercio_id && cleanUpdates.comercio_id !== '' ? parseInt(cleanUpdates.comercio_id, 10) : null;
    }
    if (cleanUpdates.latidos !== undefined) {
      cleanUpdates.latidos = cleanUpdates.latidos === '' ? 0 : (parseInt(cleanUpdates.latidos, 10) || 0);
    }
    if (cleanUpdates.steps_today !== undefined) {
      cleanUpdates.steps_today = cleanUpdates.steps_today === '' ? 0 : (parseInt(cleanUpdates.steps_today, 10) || 0);
    }
    if (cleanUpdates.racha !== undefined) {
      cleanUpdates.racha = cleanUpdates.racha === '' ? 0 : (parseInt(cleanUpdates.racha, 10) || 0);
    }
    if (cleanUpdates.daily_goal !== undefined) {
      cleanUpdates.daily_goal = cleanUpdates.daily_goal === '' ? 10000 : (parseInt(cleanUpdates.daily_goal, 10) || 10000);
    }

    const { data, error } = await supabase
      .from('users')
      .update(cleanUpdates)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) throw error;
    return data;
  },

  async deleteUser(id) {
    const { error } = await supabase.rpc('admin_eliminar_usuario', { p_id: id });
    if (error) throw new Error(error.message || 'No se pudo eliminar el usuario');
    return true;
  },

  async getAllUsers() {
    const { data, error } = await supabase
      .from('users')
      .select('id, email, name, role, latidos, steps_today, racha, comercio_id, created_at')
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  // ── Preferences ──
  async getPreferences(userId) {
    const { data, error } = await supabase
      .from('preferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) return null;
    return data;
  },

  async upsertPreferences(userId, prefs) {
    try {
      const { data: existing } = await supabase
        .from('preferences')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (existing) {
        const { data, error } = await supabase
          .from('preferences')
          .update(prefs)
          .eq('id', existing.id)
          .select()
          .maybeSingle();
        if (error) throw error;
        return data;
      } else {
        const payload = sinId({
          user_id: userId,
          theme: prefs.theme || 'light',
          language: prefs.language || 'es',
          currency: prefs.currency || 'EUR',
          ...prefs
        });
        const { data, error } = await supabase
          .from('preferences')
          .insert([payload])
          .select()
          .maybeSingle();
        if (error) throw error;
        return data;
      }
    } catch (err) {
      console.error('Error in upsertPreferences:', err);
      // Fallback try simple update
      try {
        await supabase.from('preferences').update(prefs).eq('user_id', userId);
      } catch (e) {}
    }
  },

  // ── Comercios ──
  async getComercios() {
    const { data, error } = await supabase
      .from('comercios')
      .select('*')
      .order('id', { ascending: true });

    if (error) throw error;
    return (data || []).map(c => ({
      ...c,
      bonos: typeof c.bonos === 'string' ? JSON.parse(c.bonos || '[]') : (c.bonos || []),
      horario: typeof c.horario === 'string' ? JSON.parse(c.horario || '{}') : (c.horario || {}),
      vacaciones: typeof c.vacaciones === 'string' ? JSON.parse(c.vacaciones || '{}') : (c.vacaciones || {}),
      productos: (() => { try { return typeof c.productos === 'string' ? JSON.parse(c.productos || '[]') : (c.productos || []); } catch { return []; } })(),
      latidosNecesarios: c.latidos_necesarios || c.latidosNecesarios || 200,
      aviso: c.aviso || '',
      telefono: c.telefono || '',
      email: c.email || ''
    }));
  },

  /** Sube la imagen del icono de un comercio al bucket «icons» y devuelve su URL pública. */
  async uploadComercioIcon(file) {
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const path = `comercios/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('icons').upload(path, file, {
      cacheControl: '31536000',
      upsert: false,
      contentType: file.type || undefined
    });
    if (error) throw error;
    const { data } = supabase.storage.from('icons').getPublicUrl(path);
    return data.publicUrl;
  },

  async createComercio(comercioData) {
    const payload = {
      nombre: comercioData.nombre,
      categoria: comercioData.categoria,
      direccion: comercioData.direccion,
      lat: toCoord(comercioData.lat),
      lon: toCoord(comercioData.lon),
      ...(comercioData.maps_url !== undefined ? { maps_url: comercioData.maps_url || null } : {}),
      // Descuento y latidos ya no se piden al crear el comercio: será el propio
      // negocio quien defina sus bonos (descuento o regalo). Se guardan valores neutros.
      descuento: comercioData.descuento !== undefined && comercioData.descuento !== '' ? parseFloat(comercioData.descuento) : 0,
      latidos_necesarios: (comercioData.latidosNecesarios || comercioData.latidos_necesarios)
        ? parseInt(comercioData.latidosNecesarios || comercioData.latidos_necesarios, 10)
        : 200,
      color: comercioData.color || '#000000',
      emoji: comercioData.emoji || '🏪',
      ...(comercioData.icono_url !== undefined ? { icono_url: comercioData.icono_url || null } : {}),
      bonos: typeof comercioData.bonos === 'string' ? comercioData.bonos : JSON.stringify(comercioData.bonos || []),
      horario: typeof comercioData.horario === 'string' ? comercioData.horario : JSON.stringify(comercioData.horario || {}),
      vacaciones: typeof comercioData.vacaciones === 'string' ? comercioData.vacaciones : JSON.stringify(comercioData.vacaciones || {}),
      aviso: comercioData.aviso || '',
      telefono: comercioData.telefono || '',
      email: comercioData.email || ''
    };

    const { data, error } = await supabase.from('comercios').insert([payload]).select().single();
    if (error) throw error;
    return data;
  },

  async updateComercio(id, comercioData) {
    const payload = {};
    if (comercioData.nombre !== undefined) payload.nombre = comercioData.nombre;
    if (comercioData.categoria !== undefined) payload.categoria = comercioData.categoria;
    if (comercioData.direccion !== undefined) payload.direccion = comercioData.direccion;
    if (comercioData.lat !== undefined) payload.lat = toCoord(comercioData.lat);
    if (comercioData.lon !== undefined) payload.lon = toCoord(comercioData.lon);
    if (comercioData.maps_url !== undefined) payload.maps_url = comercioData.maps_url || null;
    if (comercioData.descuento !== undefined) payload.descuento = parseFloat(comercioData.descuento);
    if (comercioData.latidosNecesarios !== undefined || comercioData.latidos_necesarios !== undefined) {
      payload.latidos_necesarios = parseInt(comercioData.latidosNecesarios || comercioData.latidos_necesarios, 10);
    }
    if (comercioData.color !== undefined) payload.color = comercioData.color;
    if (comercioData.emoji !== undefined) payload.emoji = comercioData.emoji;
    if (comercioData.icono_url !== undefined) payload.icono_url = comercioData.icono_url || null;
    if (comercioData.bonos !== undefined) {
      payload.bonos = typeof comercioData.bonos === 'string' ? comercioData.bonos : JSON.stringify(comercioData.bonos || []);
    }
    if (comercioData.horario !== undefined) {
      payload.horario = typeof comercioData.horario === 'string' ? comercioData.horario : JSON.stringify(comercioData.horario || {});
    }
    if (comercioData.vacaciones !== undefined) {
      payload.vacaciones = typeof comercioData.vacaciones === 'string' ? comercioData.vacaciones : JSON.stringify(comercioData.vacaciones || {});
    }
    if (comercioData.aviso !== undefined) payload.aviso = comercioData.aviso;
    if (comercioData.telefono !== undefined) payload.telefono = comercioData.telefono;
    if (comercioData.email !== undefined) payload.email = comercioData.email;

    const { data, error } = await supabase.from('comercios').update(payload).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  async updateComercioProductos(id, productos) {
    const numericId = Number(id);
    const prodList = Array.isArray(productos) ? productos : (typeof productos === 'string' ? JSON.parse(productos || '[]') : []);
    try {
      localStorage.setItem(`latidos_comercio_productos_${numericId}`, JSON.stringify(prodList));
    } catch (e) {}

    try {
      const payload = {
        productos: typeof productos === 'string' ? productos : JSON.stringify(prodList)
      };
      await supabase.from('comercios').update(payload).eq('id', numericId);
    } catch (e) {
      // Graceful fallback if remote column is not present
    }
    return prodList;
  },

  async deleteComercio(id) {
    const { error } = await supabase.from('comercios').delete().eq('id', id);
    if (error) throw error;
    return true;
  },

  // ── Transactions ──
  async getTransactions(userId) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('id', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  async getTransactionsByComercio(comercioNombre) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .order('id', { ascending: false });

    if (error) {
      console.error('Error fetching transactions by comercio:', error);
      return [];
    }
    if (!data) return [];
    if (!comercioNombre) return data;

    const normalize = (str) => (str || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const target = normalize(comercioNombre);

    return data.filter(t => {
      const txName = normalize(t.comercio_nombre);
      return txName === target || txName.includes(target) || target.includes(txName);
    });
  },

  /**
   * Crea un bono: el servidor comprueba el coste, descuenta los latidos y genera
   * el QR en una sola operación. Devuelve la transacción creada.
   */
  async crearBono(comercioId, coste) {
    const { data, error } = await supabase.rpc('crear_bono', {
      p_comercio_id: comercioId,
      p_coste: coste
    });
    if (error) {
      const motivos = {
        LATIDOS_INSUFICIENTES: 'Latidos insuficientes',
        BONO_ACTIVO: 'Ya tienes un código activo en curso. Espera a que termine o cancélalo.',
        BONO_NO_VALIDO: 'Este bono ya no está disponible en el comercio.',
        COMERCIO_NO_ENCONTRADO: 'Este comercio no existe.',
        COSTE_INVALIDO: 'Este bono no es válido.',
        NO_AUTENTICADO: 'Inicia sesión para canjear'
      };
      const key = Object.keys(motivos).find(k => (error.message || '').includes(k));
      throw new Error(key ? motivos[key] : 'No se pudo crear el bono. Revisa tu conexión e inténtalo de nuevo.');
    }
    return Array.isArray(data) ? data[0] : data;
  },

  /** Devuelve los latidos de mis bonos caducados sin canjear. */
  async devolverBonosCaducados() {
    const { data, error } = await supabase.rpc('devolver_bonos_caducados');
    if (error) throw error;
    return data || 0;
  },

  async getTransactionByCode(code) {
    let cleanCode = (code || '').trim().toUpperCase();
    if (!cleanCode.startsWith('LAT-') && /^\d+$/.test(cleanCode)) {
      cleanCode = `LAT-${cleanCode}`;
    }
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .ilike('code', cleanCode)
      .order('id', { ascending: false })
      .limit(1);

    if (error || !data || data.length === 0) return null;
    return data[0];
  },

  async getTransactionByQrToken(token) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('qr_token', token)
      .maybeSingle();

    if (error) throw error;
    return data;
  },

  /**
   * Canjea un bono escaneado por QR. La validación (código sin usar, no caducado,
   * del comercio y del usuario indicados) la hace la función canjear_qr en Supabase
   * de forma atómica, para que un QR no pueda reutilizarse ni falsificarse.
   */
  async canjearQr({ token, comercioId, userId, importe }) {
    const { data, error } = await supabase.rpc('canjear_qr', {
      p_token: token,
      p_comercio_id: comercioId,
      p_user_id: userId,
      p_importe: parseFloat(importe)
    });

    if (error) {
      const motivos = {
        QR_INCOMPLETO: 'El QR está incompleto o dañado.',
        IMPORTE_INVALIDO: 'Introduce un importe de compra mayor que 0.',
        QR_NO_ENCONTRADO: 'Este QR no corresponde a ningún bono.',
        QR_USUARIO_NO_COINCIDE: 'El QR no coincide con el usuario que generó el bono.',
        QR_OTRO_COMERCIO: 'Este bono pertenece a otro comercio.',
        QR_YA_CANJEADO: 'Este bono ya fue canjeado.',
        QR_CANCELADO: 'Este bono fue cancelado y sus latidos devueltos.',
        QR_CADUCADO: 'Este bono ha caducado. El cliente debe generar uno nuevo.',
        QR_NO_VALIDO: 'Este bono no se puede canjear.'
      };
      const key = Object.keys(motivos).find(k => (error.message || '').includes(k));
      if (!key && (error.code === 'PGRST202' || (error.message || '').includes('canjear_qr'))) {
        throw new Error('Falta configurar el canje por QR en Supabase (función canjear_qr).');
      }
      throw new Error(key ? motivos[key] : (error.message || 'Error al canjear el bono'));
    }
    return Array.isArray(data) ? data[0] : data;
  },

  async rechazarBono(txIdOrCode) {
    let tx = null;
    if (typeof txIdOrCode === 'number' || /^\d+$/.test(String(txIdOrCode))) {
      const { data } = await supabase
        .from('transactions')
        .select('*')
        .eq('id', parseInt(txIdOrCode, 10))
        .maybeSingle();
      tx = data;
    }
    
    if (!tx) {
      let cleanCode = (String(txIdOrCode || '')).trim().toUpperCase();
      if (!cleanCode.startsWith('LAT-') && /^\d+$/.test(cleanCode)) {
        cleanCode = `LAT-${cleanCode}`;
      }
      const { data } = await supabase
        .from('transactions')
        .select('*')
        .ilike('code', cleanCode)
        .order('id', { ascending: false })
        .limit(1);
      if (data && data.length > 0) tx = data[0];
    }

    if (!tx) throw new Error('Bono no encontrado');
    if (tx.importe_compra && parseFloat(tx.importe_compra) > 0 && tx.latidos_usados > 0) {
      throw new Error('Este bono ya fue validado y no se puede rechazar.');
    }

    // Cancelación y devolución de latidos, en el servidor y de una vez
    const { data, error } = await supabase.rpc('cancelar_bono', { p_tx_id: tx.id });
    if (error) {
      if ((error.message || '').includes('BONO_YA_CANJEADO')) {
        throw new Error('Este bono ya fue validado y no se puede rechazar.');
      }
      if ((error.message || '').includes('SIN_PERMISO')) {
        throw new Error('No puedes cancelar este bono.');
      }
      throw new Error(error.message || 'No se pudo cancelar el bono');
    }

    return {
      ...tx,
      importe_compra: 0,
      latidos_usados: 0,
      descuento: 0,
      newLatidos: typeof data?.latidos_cliente === 'number' ? data.latidos_cliente : null,
      refundedAmount: data?.devueltos ?? 0
    };
  },

  // ── Routes ──
  async getRoutes(userId) {
    const { data, error } = await supabase
      .from('routes')
      .select('*')
      .eq('user_id', userId)
      .order('id', { ascending: false });

    if (error) throw error;
    return (data || []).map(r => ({
      ...r,
      path: typeof r.path === 'string' ? JSON.parse(r.path || '[]') : (r.path || []),
      points: typeof r.points === 'string' ? JSON.parse(r.points || '[]') : (r.points || [])
    }));
  },

  async getRecommendedRoutes() {
    try {
      const { data, error } = await supabase.rpc('rutas_recomendadas');

      if (!error && data && data.length > 0) {
        const parsed = data.map(r => ({
          ...r,
          path: typeof r.path === 'string' ? JSON.parse(r.path || '[]') : (r.path || []),
          points: typeof r.points === 'string' ? JSON.parse(r.points || '[]') : (r.points || [])
        }));
        try {
          localStorage.setItem('latidos_recommended_routes', JSON.stringify(parsed));
        } catch (e) {}
        return parsed;
      }
    } catch (err) {
      console.warn('Could not fetch recommended routes from Supabase, checking fallback:', err);
    }

    try {
      const cached = localStorage.getItem('latidos_recommended_routes');
      if (cached) {
        const parsedCached = JSON.parse(cached);
        if (Array.isArray(parsedCached) && parsedCached.length > 0) {
          return parsedCached;
        }
      }
    } catch (e) {}

    return DEFAULT_POPULAR_ROUTES;
  },

  async addRecommendedRoute(routeData) {
    const payload = {
      user_id: 0,
      name: routeData.name,
      distance: parseFloat(routeData.distance) || 0,
      duration: parseInt(routeData.duration, 10) || 0,
      latidos_earned: parseInt(routeData.latidos_earned, 10) || 0,
      path: typeof routeData.path === 'string' ? routeData.path : JSON.stringify(routeData.path || []),
      points: typeof routeData.points === 'string' ? routeData.points : JSON.stringify(routeData.points || [])
    };

    let result = null;
    try {
      const { data, error } = await supabase.from('routes').insert([payload]).select().single();
      if (error) throw error;
      result = data;
    } catch (err) {
      console.warn('Supabase addRecommendedRoute fallback:', err);
      result = { ...payload, id: Date.now() };
    }

    const formatted = {
      ...result,
      path: typeof result.path === 'string' ? JSON.parse(result.path || '[]') : (result.path || []),
      points: typeof result.points === 'string' ? JSON.parse(result.points || '[]') : (result.points || [])
    };

    try {
      const current = JSON.parse(localStorage.getItem('latidos_recommended_routes') || '[]');
      const updated = [formatted, ...current.filter(r => String(r.id) !== String(formatted.id))];
      localStorage.setItem('latidos_recommended_routes', JSON.stringify(updated));
    } catch (e) {}

    return formatted;
  },

  async updateRecommendedRoute(id, updatedData) {
    const payload = {};
    if (updatedData.name !== undefined) payload.name = updatedData.name;
    if (updatedData.distance !== undefined) payload.distance = parseFloat(updatedData.distance);
    if (updatedData.duration !== undefined) payload.duration = parseInt(updatedData.duration, 10);
    if (updatedData.latidos_earned !== undefined) payload.latidos_earned = parseInt(updatedData.latidos_earned, 10);
    if (updatedData.path !== undefined) {
      payload.path = typeof updatedData.path === 'string' ? updatedData.path : JSON.stringify(updatedData.path || []);
    }
    if (updatedData.points !== undefined) {
      payload.points = typeof updatedData.points === 'string' ? updatedData.points : JSON.stringify(updatedData.points || []);
    }

    let result = null;
    try {
      const { data, error } = await supabase
        .from('routes')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } catch (err) {
      console.warn('Supabase updateRecommendedRoute fallback:', err);
      result = { id, ...payload };
    }

    const formatted = {
      ...result,
      path: typeof result.path === 'string' ? JSON.parse(result.path || '[]') : (result.path || []),
      points: typeof result.points === 'string' ? JSON.parse(result.points || '[]') : (result.points || [])
    };

    try {
      const current = JSON.parse(localStorage.getItem('latidos_recommended_routes') || '[]');
      const updated = current.map(r => String(r.id) === String(id) ? { ...r, ...formatted } : r);
      localStorage.setItem('latidos_recommended_routes', JSON.stringify(updated));
    } catch (e) {}

    return formatted;
  },

  async deleteRecommendedRoute(id) {
    try {
      await supabase.from('routes').delete().eq('id', id);
    } catch (err) {
      console.warn('Supabase deleteRecommendedRoute error:', err);
    }

    try {
      const current = JSON.parse(localStorage.getItem('latidos_recommended_routes') || '[]');
      const updated = current.filter(r => String(r.id) !== String(id));
      localStorage.setItem('latidos_recommended_routes', JSON.stringify(updated));
    } catch (e) {}

    return true;
  },

  async addRoute(routeData) {
    const payload = {
      user_id: routeData.user_id,
      name: routeData.name,
      distance: routeData.distance,
      duration: routeData.duration,
      latidos_earned: routeData.latidos_earned,
      path: typeof routeData.path === 'string' ? routeData.path : JSON.stringify(routeData.path || []),
      points: typeof routeData.points === 'string' ? routeData.points : JSON.stringify(routeData.points || [])
    };

    const { data, error } = await supabase.from('routes').insert([payload]).select().single();
    if (error) throw error;

    return {
      ...data,
      path: typeof data.path === 'string' ? JSON.parse(data.path || '[]') : (data.path || []),
      points: typeof data.points === 'string' ? JSON.parse(data.points || '[]') : (data.points || [])
    };
  },

  async updateRoute(id, updatedData) {
    const payload = {};
    if (updatedData.name !== undefined) payload.name = updatedData.name;
    if (updatedData.points !== undefined) {
      payload.points = typeof updatedData.points === 'string' ? updatedData.points : JSON.stringify(updatedData.points || []);
    }

    const { data, error } = await supabase
      .from('routes')
      .update(payload)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return {
      ...data,
      path: typeof data.path === 'string' ? JSON.parse(data.path || '[]') : (data.path || []),
      points: typeof data.points === 'string' ? JSON.parse(data.points || '[]') : (data.points || [])
    };
  },

  async deleteRoute(id) {
    const { error } = await supabase.from('routes').delete().eq('id', id);
    if (error) throw error;
    return true;
  },

  // ── Activity ──
  async getActivity(userId) {
    const { data, error } = await supabase
      .from('activity')
      .select('*')
      .eq('user_id', userId)
      .order('fecha', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  /**
   * Envía los pasos que lleva hoy el usuario. El servidor decide cuántos latidos
   * le tocan (solo la diferencia, con límite por minuto y diario) y devuelve
   * { pasos, latidos, latidos_sumados, fecha }.
   */
  async registrarPasos(pasosHoy) {
    const { data, error } = await supabase.rpc('registrar_pasos', {
      p_pasos_hoy: Math.max(0, Math.floor(Number(pasosHoy) || 0))
    });
    if (error) throw error;
    return data;
  },

  async reiniciarPasosSiNuevoDia() {
    const { error } = await supabase.rpc('reiniciar_pasos_si_nuevo_dia');
    if (error) throw error;
  },

  // ── Admin Stats ──
  async getAdminStats() {
    const [usersRes, txRes] = await Promise.all([
      supabase.from('users').select('*'),
      supabase.from('transactions').select('*')
    ]);

    const users = usersRes.data || [];
    const txs = txRes.data || [];

    let totalLatidos = 0;
    let totalSteps = 0;
    users.forEach(u => {
      totalLatidos += (u.latidos || 0);
      totalSteps += (u.steps_today || 0);
    });

    let totalLatidosGastados = 0;
    let totalDescuentos = 0;
    txs.forEach(t => {
      totalLatidosGastados += (t.latidos_usados || 0);
      totalDescuentos += (t.descuento || 0);
    });

    return {
      totalUsers: users.length,
      totalLatidos,
      totalSteps,
      totalTransactions: txs.length,
      totalLatidosGastados,
      totalDescuentos
    };
  }
};
