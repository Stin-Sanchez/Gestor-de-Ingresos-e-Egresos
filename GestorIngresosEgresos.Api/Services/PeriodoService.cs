using System.Globalization;
using GestorIngresosEgresos.Api.Modelo;
using GestorIngresosEgresos.Api.Repository;

namespace GestorIngresosEgresos.Api.Services;

public record ConfigPeriodos(int DiaCorte, int DiasGracia);

public class PeriodoService(PeriodoRepository repo, UsuarioRepository usuarioRepo)
{
    public List<Periodo> ObtenerTodos(int usuarioId)
    {
        var cfg = ObtenerConfig(usuarioId);
        repo.CerrarVencidos(usuarioId, cfg.DiasGracia);
        return repo.ObtenerTodos(usuarioId);
    }

    public Pagina<Periodo> ObtenerPagina(int usuarioId, PedidoPagina pedido)
    {
        repo.CerrarVencidos(usuarioId, ObtenerConfig(usuarioId).DiasGracia);
        return repo.ObtenerPagina(usuarioId, pedido);
    }

    public Pagina<MovimientoDto> ObtenerMovimientos(int usuarioId, int periodoId, string? q, int? categoriaId, PedidoPagina pedido) =>
        repo.ObtenerMovimientos(usuarioId, periodoId, q, categoriaId, pedido);

    public ResumenPeriodoDto Resumen(int usuarioId, int periodoId)
    {
        _ = repo.ObtenerPorId(usuarioId, periodoId) ?? throw new KeyNotFoundException("Periodo no encontrado.");
        return repo.Resumen(periodoId);
    }

    public List<TendenciaDto> Tendencia(int usuarioId, int cantidad) => repo.Tendencia(usuarioId, Math.Clamp(cantidad, 1, 24));

    public ConfigPeriodos ObtenerConfig(int usuarioId)
    {
        var u = usuarioRepo.ObtenerPorId(usuarioId) ?? throw new KeyNotFoundException("Usuario no encontrado.");
        return new ConfigPeriodos(u.DiaCorte, u.DiasGracia);
    }

    // Cambiar el corte solo afecta a los periodos que se creen despues: mover las fechas
    // de los que ya tienen movimientos dejaria gastos fuera del rango de su propio periodo.
    public void GuardarConfig(int usuarioId, int diaCorte, int diasGracia)
    {
        if (diaCorte is < 1 or > 31)
            throw new ArgumentException("El dia de corte debe estar entre 1 y 31.");
        if (diasGracia is < 0 or > 28)
            throw new ArgumentException("Los dias de gracia deben estar entre 0 y 28.");
        usuarioRepo.ActualizarConfigPeriodos(usuarioId, diaCorte, diasGracia);
    }

    // No hay scheduler: el cierre se evalua cuando el usuario entra. Es suficiente porque
    // lo unico que el estado gobierna son las escrituras, que solo ocurren estando dentro.
    public int CerrarVencidos(int usuarioId) => repo.CerrarVencidos(usuarioId, ObtenerConfig(usuarioId).DiasGracia);

    // Retorna el periodo del mes. Si es el periodo vigente y no existe, lo crea.
    public Periodo? ObtenerOCrearPeriodo(int usuarioId, int anio, int mes)
    {
        var cfg = ObtenerConfig(usuarioId);
        repo.CerrarVencidos(usuarioId, cfg.DiasGracia);

        var p = repo.ObtenerPorMes(usuarioId, anio, mes);
        if (p != null) return p;

        if ((anio, mes) != Periodo.MesNatural(DateTime.Today, cfg.DiaCorte)) return null;

        var (fechaInicio, fechaFin) = Periodo.RangoDe(anio, mes, cfg.DiaCorte);
        string nombre = fechaInicio.ToString("MMMM yyyy", new CultureInfo("es-ES"));
        nombre = char.ToUpper(nombre[0]) + nombre[1..];

        return repo.Guardar(new Periodo
        {
            UsuarioId = usuarioId,
            Nombre = nombre,
            FechaInicio = fechaInicio,
            FechaFin = fechaFin,
            SaldoInicial = 0,
            Estado = EstadoPeriodo.ABIERTO
        });
    }

    public Periodo? ObtenerPorId(int usuarioId, int id) => repo.ObtenerPorId(usuarioId, id);

    public void CerrarPeriodo(int usuarioId, int periodoId) => repo.Cerrar(usuarioId, periodoId);

    public void ReabrirPeriodo(int usuarioId, int periodoId)
    {
        var p = repo.ObtenerPorId(usuarioId, periodoId) ?? throw new KeyNotFoundException("Periodo no encontrado.");
        if (p.Abierto) throw new InvalidOperationException("El periodo ya esta abierto.");
        repo.Reabrir(usuarioId, periodoId);
    }

    // Unica puerta para todo lo que baja el saldo: egresos (crear/editar), abonos a deudas
    // y quitar o reducir ingresos. "delta" es cuanto cambia el saldo. Los mensajes dicen que
    // paso y que hacer, no solo que no se puede.
    // ponytail: leer y luego escribir sin bloqueo; dos egresos simultaneos podrian pasar
    // ambos. Basta para un usuario a la vez; SELECT ... FOR UPDATE si llega a importar.
    public void ExigirSaldo(int usuarioId, int periodoId, decimal delta, bool esEgreso)
    {
        decimal disponible = repo.Disponible(usuarioId, periodoId);
        if (Periodo.PermiteCambio(disponible, delta)) return;

        if (!esEgreso)
            throw new InvalidOperationException(
                $"No puedes quitar ese dinero: ya lo usaste en egresos y te quedarías en ${disponible + delta:N2}. " +
                "Borra o ajusta primero algún egreso.");
        throw new InvalidOperationException(disponible <= 0
            ? "Todavía no tienes dinero disponible este mes. Registra primero un ingreso (tu sueldo, por ejemplo) y después el egreso."
            : $"Este egreso es de ${-delta:N2} y solo tienes ${disponible:N2} disponibles. Registra el ingreso que falta o baja el monto.");
    }

    // Unica puerta de escritura sobre un periodo. Todos los servicios que graban algo
    // ligado a un periodo pasan por aqui, para que ninguno se quede sin la validacion.
    public Periodo ExigirAbierto(int usuarioId, int periodoId)
    {
        var p = repo.ObtenerPorId(usuarioId, periodoId)
            ?? throw new KeyNotFoundException("No hay periodo para esta transaccion.");
        if (!p.Abierto)
            throw new InvalidOperationException(
                $"El periodo \"{p.Nombre}\" esta cerrado. Reabrelo desde Ajustes para poder registrar movimientos.");
        return p;
    }
}
