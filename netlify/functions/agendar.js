/**
 * SOS Lava Car — Netlify Function
 * Endpoint: /.netlify/functions/agendar
 *
 * Recebe POST do contatos.html, autentica com a service account
 * via JWT, e cria evento no Google Agenda.
 *
 * Configuração:
 *  - Cole o conteúdo do sos-lava-car-6a8ff19b939e.json
 *    na variável de ambiente GOOGLE_SERVICE_ACCOUNT_JSON no Netlify.
 *  - A agenda já está configurada abaixo (CALENDAR_ID).
 */

const crypto = require('crypto');

const CALENDAR_ID = '64a9991c7a799b4d9c5bb4468b124924e062c6a4455a5a497aec4b4678894326@group.calendar.google.com';

const SERVICE_DURATIONS = {
  simples: 60,
  higienizacao: 180,
  detalhamento: 300,
  outro: 90
};

const SERVICE_NAMES = {
  simples: 'Lavagem Simples',
  higienizacao: 'Higienização Completa',
  detalhamento: 'Detalhamento',
  outro: 'Outro serviço'
};

// ============ ENTRADA ============
exports.handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: corsHeaders()
    };
  }

  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'Método não permitido' });
  }

  // Parse do body
  let data;
  try {
    data = JSON.parse(event.body || '{}');
  } catch (e) {
    return jsonResponse(400, { ok: false, error: 'JSON inválido' });
  }

  const { nome, telefone, servico, data: dia, hora, modelo, obs } = data;

  if (!nome || !telefone || !servico || !dia || !hora) {
    return jsonResponse(400, {
      ok: false,
      error: 'Campos obrigatórios: nome, telefone, servico, data, hora.'
    });
  }

  if (!SERVICE_DURATIONS[servico]) {
    return jsonResponse(400, { ok: false, error: 'Serviço inválido' });
  }

  // Carrega credenciais da env var
  let credentials;
  try {
    credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  } catch (e) {
    console.error('Erro ao ler GOOGLE_SERVICE_ACCOUNT_JSON:', e.message);
    return jsonResponse(500, {
      ok: false,
      error: 'Configuração do servidor ausente (variável GOOGLE_SERVICE_ACCOUNT_JSON).'
    });
  }

  // Monta o evento
  const startDateTime = `${dia}T${hora}:00`;
  const endDateTime = somarMinutos(startDateTime, SERVICE_DURATIONS[servico]);

  const calendarEvent = {
    summary: `${SERVICE_NAMES[servico]} — ${nome}`,
    description: [
      `Cliente: ${nome}`,
      `WhatsApp: ${telefone}`,
      `Serviço: ${SERVICE_NAMES[servico]}`,
      modelo ? `Veículo: ${modelo}` : null,
      obs ? `Observações: ${obs}` : null,
      `Agendado via site em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })}`
    ].filter(Boolean).join('\n'),
    start: { dateTime: startDateTime, timeZone: 'America/Cuiaba' },
    end: { dateTime: endDateTime, timeZone: 'America/Cuiaba' },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 60 },
        { method: 'popup', minutes: 10 }
      ]
    }
  };

  try {
    const accessToken = await getAccessToken(credentials);
    const result = await createCalendarEvent(accessToken, calendarEvent);
    return jsonResponse(200, {
      ok: true,
      eventId: result.id,
      htmlLink: result.htmlLink
    });
  } catch (err) {
    console.error('Erro Calendar API:', err.message, err.detail || '');
    return jsonResponse(500, {
      ok: false,
      error: 'Falha ao criar evento: ' + err.message
    });
  }
};

// ============ GOOGLE AUTH (JWT manual) ============
async function getAccessToken(credentials) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/calendar.events',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  };

  const jwt = createJwt(header, payload, credentials.private_key);
  const privateKey = credentials.private_key;

  // Assina com a chave privada
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(jwt);
  const signature = sign.sign(privateKey, 'base64url');

  const assertion = `${jwt}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });

  const json = await res.json();
  if (!json.access_token) {
    throw new Error('Não consegui access token: ' + JSON.stringify(json));
  }
  return json.access_token;
}

function createJwt(header, payload, _privateKey) {
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${encode(header)}.${encode(payload)}`;
}

// ============ CALENDAR API ============
async function createCalendarEvent(accessToken, event) {
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CALENDAR_ID)}/events`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(event)
  });

  const json = await res.json();
  if (!res.ok) {
    const detail = json.error ? json.error.message : res.statusText;
    const e = new Error(detail);
    e.detail = json;
    throw e;
  }
  return json;
}

// ============ HELPERS ============
function somarMinutos(dateTimeStr, minutos) {
  const d = new Date(dateTimeStr);
  d.setMinutes(d.getMinutes() + minutos);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
    body: JSON.stringify(body)
  };
}
