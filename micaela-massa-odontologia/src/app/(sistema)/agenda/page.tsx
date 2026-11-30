import type { Metadata } from 'next';
import Link from 'next/link';
import { Avatar } from '@/components/ui/Avatar';
import { EstadoDeTurno, EtiquetasPaciente, SinAcceso } from '@/components/ui/Etiquetas';
import { PreguntaRegreso, ResumenRegreso } from '@/components/ui/Regreso';
import { baseDeDatos } from '@/db/client';
import { enlaceRecordatorioWhatsApp, esEstadoFinal, puedeCambiarEstado, type EstadoTurno } from '@/domain/agenda/turnos';
import { puede } from '@/domain/permisos/permisos';
import { capitalizar, esFechaValida, formatoFechaLarga, formatoHora, hoyEnArgentina, sumarDias } from '@/lib/fechas';
import { agendaDelDia, type TurnoAgenda } from '@/server/agenda';
import { indicacionesDeTurnos, type IndicacionResumen } from '@/server/pendientes';
import { usuarioActual } from '@/server/sesion';
import { registrarRegresoAccion } from '../pendientes/acciones';
import { cambiarEstadoAccion } from './acciones';

export const metadata: Metadata = { title: 'Agenda · Micaela Massa Odontología' };

/** Botones que se ofrecen en cada turno, en el orden en que suele avanzar el día. */
/** Los que ocupan la agenda: los mismos que cuenta el resumen del día como "turnos". */
const ACTIVOS: EstadoTurno[] = ['reservado', 'confirmado', 'en_sala', 'atendido'];
const SIN_EFECTO: { estado: EstadoTurno; singular: string; plural: string }[] = [
  { estado: 'ausente', singular: 'ausente', plural: 'ausentes' },
  { estado: 'cancelado', singular: 'cancelado', plural: 'cancelados' },
  { estado: 'reprogramado', singular: 'reprogramado', plural: 'reprogramados' },
];

/** "4 turnos · 1 reprogramado": igual que el resumen de arriba, y aparte lo que ya no ocupa lugar. */
function cantidadDeTurnos(turnos: { estado: EstadoTurno }[]): string {
  if (turnos.length === 0) return 'Sin turnos';
  const activos = turnos.filter((t) => ACTIVOS.includes(t.estado)).length;
  const partes = [`${activos} ${activos === 1 ? 'turno' : 'turnos'}`];
  for (const { estado, singular, plural } of SIN_EFECTO) {
    const n = turnos.filter((t) => t.estado === estado).length;
    if (n > 0) partes.push(`${n} ${n === 1 ? singular : plural}`);
  }
  return partes.join(' · ');
}

const ACCIONES: { estado: EstadoTurno; texto: string }[] = [
  { estado: 'confirmado', texto: 'Confirmó' },
  { estado: 'en_sala', texto: 'Llegó' },
  { estado: 'atendido', texto: 'Atendido' },
  { estado: 'ausente', texto: 'Ausente' },
  { estado: 'cancelado', texto: 'Cancelar' },
];

interface Props {
  searchParams: Promise<{ fecha?: string; profesional?: string; error?: string; aviso?: string }>;
}

export default async function PaginaAgenda({ searchParams }: Props) {
  const parametros = await searchParams;
  const usuario = await usuarioActual();
  if (!puede(usuario, 'turnos.ver')) {
    return (
      <main className="contenedor">
        <SinAcceso mensaje="Tu usuario no tiene acceso a la agenda." />
      </main>
    );
  }

  const hoy = hoyEnArgentina();
  const fecha = parametros.fecha && esFechaValida(parametros.fecha) ? parametros.fecha : hoy;
  const db = await baseDeDatos();
  const todos = await agendaDelDia(db, usuario, fecha);
  const agenda = parametros.profesional ? todos.filter((p) => p.id === parametros.profesional) : todos;
  const gestiona = puede(usuario, 'turnos.gestionar');
  const verHistoriaClinica = puede(usuario, 'hc.ver');

  const turnos = agenda.flatMap((p) => p.turnos);
  // "¿Cuándo debería volver?" de los turnos atendidos.
  const indicaciones = await indicacionesDeTurnos(
    db,
    usuario,
    turnos.filter((t) => t.estado === 'atendido').map((t) => t.id),
  );
  const puedeIndicar = puede(usuario, 'seguimientos.gestionar');
  const contar = (estados: EstadoTurno[]) => turnos.filter((t) => estados.includes(t.estado)).length;
  const cantidad = (estados: EstadoTurno[], singular: string, plural: string) => {
    const n = contar(estados);
    return `${n} ${n === 1 ? singular : plural}`;
  };
  const conProfesional = (f: string) => `/agenda?${new URLSearchParams({ fecha: f, ...(parametros.profesional ? { profesional: parametros.profesional } : {}) })}`;

  return (
    <main className="contenedor">
      <header className="encabezado">
        <div>
          <h1>{capitalizar(formatoFechaLarga(fecha))}</h1>
          <span className="suave">{fecha === hoy ? 'Hoy' : fecha < hoy ? 'Día pasado' : 'Próximamente'}</span>
        </div>
        {gestiona && (
          <Link className="boton primario" href={`/agenda/nuevo?fecha=${fecha}`}>
            Nuevo turno
          </Link>
        )}
      </header>

      <div className="controles-agenda">
        <Link className="boton" href={conProfesional(sumarDias(fecha, -1))} aria-label="Día anterior">
          ←
        </Link>
        <Link className="boton" href={conProfesional(hoy)}>
          Hoy
        </Link>
        <Link className="boton" href={conProfesional(sumarDias(fecha, 1))} aria-label="Día siguiente">
          →
        </Link>
        <form className="controles-agenda" style={{ margin: 0 }} action="/agenda">
          <label className="campo">
            <span>Fecha</span>
            <input type="date" name="fecha" defaultValue={fecha} />
          </label>
          <label className="campo">
            <span>Profesional</span>
            <select name="profesional" defaultValue={parametros.profesional ?? ''}>
              <option value="">Todos</option>
              {todos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre} {p.apellido}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="boton">
            Ver
          </button>
        </form>
      </div>

      {parametros.error && (
        <div className="aviso error" role="alert" style={{ marginBottom: 16 }}>
          {parametros.error}
        </div>
      )}
      {parametros.aviso && (
        <div className="aviso ok" role="status" style={{ marginBottom: 16 }}>
          {parametros.aviso}
        </div>
      )}

      <p className="resumen-dia">
        <strong>{cantidad(ACTIVOS, 'turno', 'turnos')}</strong>
        <span>{cantidad(['confirmado'], 'confirmado', 'confirmados')}</span>
        <span>{contar(['en_sala'])} en sala</span>
        <span>{cantidad(['atendido'], 'atendido', 'atendidos')}</span>
        <span>{cantidad(['ausente'], 'ausente', 'ausentes')}</span>
      </p>

      {agenda.map((profesional) => (
        <section key={profesional.id} className="tarjeta agenda-profesional" aria-labelledby={`prof-${profesional.id}`}>
          <h2 id={`prof-${profesional.id}`}>
            {profesional.nombre} {profesional.apellido}
            <span className="suave" style={{ fontWeight: 400, fontSize: '0.88rem' }}>
              {cantidadDeTurnos(profesional.turnos)}
            </span>
          </h2>
          {profesional.turnos.map((turno) => (
            <Turno
              key={turno.id}
              turno={turno}
              profesional={profesional.nombre}
              profesionalId={profesional.id}
              gestiona={gestiona}
              fecha={fecha}
              filtro={parametros.profesional}
              indicacion={indicaciones.get(turno.id) ?? null}
              puedeIndicar={puedeIndicar}
              historiaClinica={verHistoriaClinica}
            />
          ))}
        </section>
      ))}
    </main>
  );
}

interface PropsTurno {
  turno: TurnoAgenda;
  profesional: string;
  profesionalId: string;
  gestiona: boolean;
  fecha: string;
  filtro?: string;
  indicacion: IndicacionResumen | null;
  puedeIndicar: boolean;
  /** Muestra el enlace a la historia clínica (solo profesionales). */
  historiaClinica?: boolean;
}

function Turno({ turno, profesional, profesionalId, gestiona, fecha, filtro, indicacion, puedeIndicar, historiaClinica = false }: PropsTurno) {
  const { paciente } = turno;
  const pregunta = (
    <PreguntaRegreso
      accion={registrarRegresoAccion}
      pacienteId={paciente.id}
      turnoId={turno.id}
      volverA="agenda"
      fecha={fecha}
      filtroProfesional={filtro}
      profesionalId={profesionalId}
    />
  );
  const pendiente = turno.estado === 'reservado' || turno.estado === 'confirmado';
  const whatsapp =
    paciente.telefono && paciente.aceptaMensajes
      ? enlaceRecordatorioWhatsApp({ telefono: paciente.telefono, nombrePaciente: paciente.nombre, inicio: turno.inicio, profesional })
      : null;

  return (
    <article
      id={`turno-${turno.id}`}
      className={`turno${esEstadoFinal(turno.estado) && turno.estado !== 'atendido' ? ' terminado' : ''}`}
      aria-label={`${formatoHora(turno.inicio)}, ${paciente.nombre} ${paciente.apellido}`}
    >
      <div className="turno-hora">
        {formatoHora(turno.inicio)}
        <small>a {formatoHora(turno.fin)}</small>
      </div>
      <div className="turno-foto">
        <Avatar pacienteId={paciente.id} nombre={paciente.nombre} apellido={paciente.apellido} fotoKey={paciente.fotoKey} />
      </div>
      <div className="turno-paciente">
        <Link href={`/pacientes/${paciente.id}`}>
          {paciente.apellido}, {paciente.nombre}
        </Link>{' '}
        <span className="suave">
          · {paciente.edad} años · {paciente.documento}
        </span>
      </div>
      <div className="turno-estado">
        <EstadoDeTurno estado={turno.estado} />
      </div>
      <div className="turno-detalle">
        <span>
          {turno.motivo ?? 'Sin motivo cargado'}
          {turno.sillon ? ` · ${turno.sillon}` : ''}
        </span>
        <EtiquetasPaciente alertas={paciente.alertas} homonimos={paciente.homonimos} />
        {historiaClinica && (
          <Link className="boton chico enlace-hc" href={`/pacientes/${paciente.id}/historia-clinica?turno=${turno.id}`}>
            Historia clínica
          </Link>
        )}
      </div>
      {gestiona && !esEstadoFinal(turno.estado) && (
        <div className="turno-acciones">
          {ACCIONES.filter((a) => puedeCambiarEstado(turno.estado, a.estado)).map((a) => (
            <form key={a.estado} action={cambiarEstadoAccion}>
              <input type="hidden" name="turnoId" value={turno.id} />
              <input type="hidden" name="estado" value={a.estado} />
              <input type="hidden" name="fecha" value={fecha} />
              {filtro && <input type="hidden" name="profesional" value={filtro} />}
              <button type="submit" className="boton chico">
                {a.texto}
              </button>
            </form>
          ))}
          {(pendiente || turno.estado === 'ausente') && (
            <Link className="boton chico" href={`/agenda/nuevo?reprogramar=${turno.id}`}>
              Reprogramar
            </Link>
          )}
          {pendiente &&
            (whatsapp ? (
              <a className="boton chico" href={whatsapp} target="_blank" rel="noopener noreferrer">
                Recordar por WhatsApp
              </a>
            ) : (
              <span className="suave" style={{ fontSize: '0.82rem', alignSelf: 'center' }}>
                {paciente.telefono ? 'Sin permiso para mensajes' : 'Sin teléfono'}
              </span>
            ))}
        </div>
      )}
      {turno.estado === 'atendido' && (indicacion || puedeIndicar) && (
        <div className={`turno-regreso${indicacion ? '' : ' sin-indicar'}`}>
          {indicacion ? (
            <>
              <ResumenRegreso indicacion={indicacion} />
              {puedeIndicar && (
                <details className="cambiar-regreso">
                  <summary>Cambiar</summary>
                  {pregunta}
                </details>
              )}
            </>
          ) : (
            pregunta
          )}
        </div>
      )}
    </article>
  );
}
