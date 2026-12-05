using GestorIngresosEgresos.Api.Data;
using GestorIngresosEgresos.Api.Modelo;
using MySql.Data.MySqlClient;

namespace GestorIngresosEgresos.Api.Repository;

public class PeriodoRepository(Db db)
{
    public List<Periodo> ObtenerTodos(int usuarioId)
    {
        var lista = new List<Periodo>();
        const string sql = "SELECT * FROM periodos WHERE usuario_id = @uid ORDER BY fecha_inicio DESC";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        using var r = cmd.ExecuteReader();
        while (r.Read()) lista.Add(Mapear(r));
        return lista;
    }

    public Pagina<Periodo> ObtenerPagina(int usuarioId, PedidoPagina pedido) =>
        db.Paginar("SELECT * FROM periodos WHERE usuario_id = @uid ORDER BY fecha_inicio DESC",
            ps => ps.AddWithValue("@uid", usuarioId), Mapear, pedido);

    // Ingresos y egresos del periodo como una sola cuenta, filtrada y paginada en la base.
    // categoriaId: null = todos, 0 = egresos sin categoria, N = egresos de esa categoria.
    public Pagina<MovimientoDto> ObtenerMovimientos(int usuarioId, int periodoId, string? busqueda, int? categoriaId, PedidoPagina pedido)
    {
        const string sql = @"
            SELECT * FROM (
                SELECT 'ingreso' AS clase, i.id, i.periodo_id, i.monto, i.fecha, i.descripcion,
                       NULL AS categoria_id, '' AS categoria_nombre, i.tipo AS tipo_ingreso,
                       i.deuda_id IS NOT NULL AS ligado, 0 AS es_sobre
                FROM ingresos i JOIN periodos p ON p.id = i.periodo_id
                WHERE i.periodo_id = @pid AND p.usuario_id = @uid
                UNION ALL
                SELECT 'gasto', g.id, g.periodo_id, g.monto, g.fecha, g.descripcion,
                       g.categoria_id, COALESCE(c.nombre, ''), NULL,
                       g.deuda_id IS NOT NULL, g.es_sobre
                FROM gastos g JOIN periodos p ON p.id = g.periodo_id
                LEFT JOIN categorias_gasto c ON c.id = g.categoria_id
                WHERE g.periodo_id = @pid AND p.usuario_id = @uid
            ) m
            WHERE (@q IS NULL OR m.descripcion LIKE @q OR m.categoria_nombre LIKE @q)
              AND (@cat IS NULL OR (m.clase = 'gasto' AND COALESCE(m.categoria_id, 0) = @cat))
            ORDER BY m.fecha DESC, m.id DESC";

        // % y _ son comodines de LIKE: escapados, "50%" busca el texto "50%".
        string? q = string.IsNullOrWhiteSpace(busqueda) ? null
            : "%" + busqueda.Trim().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";

        return db.Paginar(sql, ps =>
        {
            ps.AddWithValue("@pid", periodoId);
            ps.AddWithValue("@uid", usuarioId);
            ps.AddWithValue("@q", (object?)q ?? DBNull.Value);
            ps.AddWithValue("@cat", (object?)categoriaId ?? DBNull.Value);
        }, r =>
        {
            bool ingreso = r.GetString("clase") == "ingreso";
            // Los literales del UNION no llegan tipados como bool desde MySQL.
            bool ligado = Convert.ToInt32(r["ligado"]) == 1;
            int catOrd = r.GetOrdinal("categoria_id");
            int tipoOrd = r.GetOrdinal("tipo_ingreso");
            return new MovimientoDto(
                r.GetString("clase"), r.GetInt32("id"), r.GetInt32("periodo_id"), r.GetDecimal("monto"),
                r.GetDateTime("fecha"), r.GetString("descripcion"),
                r.IsDBNull(catOrd) ? null : Convert.ToInt32(r[catOrd]), r.GetString("categoria_nombre"),
                r.IsDBNull(tipoOrd) ? null : Enum.Parse<TipoIngreso>(r.GetString(tipoOrd)),
                EsCobro: ingreso && ligado, EsAbono: !ingreso && ligado,
                EsSobre: Convert.ToInt32(r["es_sobre"]) == 1);
        }, pedido);
    }

    // Totales del periodo y gasto por categoria: lo que antes la web sumaba bajando todo.
    // Quien llama ya verifico que el periodo es del usuario.
    public ResumenPeriodoDto Resumen(int periodoId)
    {
        using var conn = db.Open();
        decimal Suma(string tabla)
        {
            using var cmd = new MySqlCommand($"SELECT COALESCE(SUM(monto), 0) FROM {tabla} WHERE periodo_id = @pid", conn);
            cmd.Parameters.AddWithValue("@pid", periodoId);
            return Convert.ToDecimal(cmd.ExecuteScalar());
        }
        decimal ingresos = Suma("ingresos"), gastos = Suma("gastos");

        var porCategoria = new List<GastoCategoriaDto>();
        using var cat = new MySqlCommand(@"SELECT g.categoria_id, c.nombre, SUM(g.monto) AS monto
                                           FROM gastos g LEFT JOIN categorias_gasto c ON c.id = g.categoria_id
                                           WHERE g.periodo_id = @pid
                                           GROUP BY g.categoria_id, c.nombre
                                           ORDER BY monto DESC", conn);
        cat.Parameters.AddWithValue("@pid", periodoId);
        using (var r = cat.ExecuteReader())
            while (r.Read())
                porCategoria.Add(new GastoCategoriaDto(
                    r.IsDBNull(0) ? null : r.GetInt32(0), r.IsDBNull(1) ? null : r.GetString(1), r.GetDecimal(2)));

        var porDia = new List<GastoDiaDto>();
        using var dia = new MySqlCommand(@"SELECT fecha, SUM(monto) FROM gastos WHERE periodo_id = @pid
                                           GROUP BY fecha ORDER BY fecha", conn);
        dia.Parameters.AddWithValue("@pid", periodoId);
        using (var r = dia.ExecuteReader())
            while (r.Read()) porDia.Add(new GastoDiaDto(r.GetDateTime(0), r.GetDecimal(1)));

        return new ResumenPeriodoDto(ingresos, gastos, porCategoria) { PorDia = porDia };
    }

    // Saldo actual del periodo: lo que hay para gastar.
    public decimal Disponible(int usuarioId, int periodoId)
    {
        const string sql = @"SELECT p.saldo_inicial
                               + COALESCE((SELECT SUM(i.monto) FROM ingresos i WHERE i.periodo_id = p.id), 0)
                               - COALESCE((SELECT SUM(g.monto) FROM gastos g WHERE g.periodo_id = p.id), 0)
                             FROM periodos p WHERE p.id = @pid AND p.usuario_id = @uid";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@pid", periodoId);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        return cmd.ExecuteScalar() is { } v and not DBNull ? Convert.ToDecimal(v)
            : throw new KeyNotFoundException("Periodo no encontrado.");
    }

    // Ingresos y egresos de los ultimos N periodos, del mas viejo al mas nuevo (eje X del grafico).
    public List<TendenciaDto> Tendencia(int usuarioId, int cantidad)
    {
        const string sql = @"
            SELECT * FROM (
                SELECT p.id, p.nombre, p.fecha_inicio,
                       (SELECT COALESCE(SUM(i.monto), 0) FROM ingresos i WHERE i.periodo_id = p.id) AS ingresos,
                       (SELECT COALESCE(SUM(g.monto), 0) FROM gastos g WHERE g.periodo_id = p.id) AS gastos
                FROM periodos p WHERE p.usuario_id = @uid
                ORDER BY p.fecha_inicio DESC LIMIT @n
            ) t ORDER BY t.fecha_inicio";
        var lista = new List<TendenciaDto>();
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        cmd.Parameters.AddWithValue("@n", cantidad);
        using var r = cmd.ExecuteReader();
        while (r.Read())
            lista.Add(new TendenciaDto(r.GetInt32("id"), r.GetString("nombre"), r.GetDecimal("ingresos"), r.GetDecimal("gastos")));
        return lista;
    }

    public Periodo? ObtenerPorId(int usuarioId, int id)
    {
        const string sql = "SELECT * FROM periodos WHERE id = @id AND usuario_id = @uid";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        using var r = cmd.ExecuteReader();
        return r.Read() ? Mapear(r) : null;
    }

    public Periodo? ObtenerPorMes(int usuarioId, int anio, int mes)
    {
        const string sql = "SELECT * FROM periodos WHERE usuario_id = @uid AND YEAR(fecha_inicio)=@a AND MONTH(fecha_inicio)=@m LIMIT 1";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        cmd.Parameters.AddWithValue("@a", anio);
        cmd.Parameters.AddWithValue("@m", mes);
        using var r = cmd.ExecuteReader();
        return r.Read() ? Mapear(r) : null;
    }

    public Periodo Guardar(Periodo p)
    {
        const string sql = @"INSERT INTO periodos (usuario_id, nombre, fecha_inicio, fecha_fin, saldo_inicial, estado)
                           VALUES (@uid, @nombre, @ini, @fin, @saldo, @estado);
                           SELECT LAST_INSERT_ID();";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@uid", p.UsuarioId);
        cmd.Parameters.AddWithValue("@nombre", p.Nombre);
        cmd.Parameters.AddWithValue("@ini", p.FechaInicio.Date);
        cmd.Parameters.AddWithValue("@fin", p.FechaFin.Date);
        cmd.Parameters.AddWithValue("@saldo", p.SaldoInicial);
        cmd.Parameters.AddWithValue("@estado", p.Estado.ToString());
        p.Id = Convert.ToInt32(cmd.ExecuteScalar());
        return p;
    }

    public void Cerrar(int usuarioId, int id)
    {
        const string sql = "UPDATE periodos SET estado = 'CERRADO' WHERE id = @id AND usuario_id = @uid";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        cmd.ExecuteNonQuery();
    }

    // Reabrir marca el periodo para que el cierre automatico lo deje en paz: si no,
    // la siguiente carga de la app volveria a cerrarlo y la reapertura seria inutil.
    public void Reabrir(int usuarioId, int id)
    {
        const string sql = "UPDATE periodos SET estado = 'ABIERTO', reabierto = 1 WHERE id = @id AND usuario_id = @uid";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        cmd.ExecuteNonQuery();
    }

    // Cierre automatico: un UPDATE en bloque en vez de traer los periodos y cerrarlos
    // uno a uno. La condicion es la misma que Periodo.DebeCerrarse, que es la version
    // verificable en el self-check.
    public int CerrarVencidos(int usuarioId, int diasGracia)
    {
        const string sql = @"UPDATE periodos SET estado = 'CERRADO'
                             WHERE usuario_id = @uid AND estado = 'ABIERTO' AND reabierto = 0
                               AND fecha_fin < DATE_SUB(CURDATE(), INTERVAL @gracia DAY)";
        using var conn = db.Open();
        using var cmd = new MySqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        cmd.Parameters.AddWithValue("@gracia", diasGracia);
        return cmd.ExecuteNonQuery();
    }

    private static Periodo Mapear(MySqlDataReader r) => new()
    {
        Id = r.GetInt32("id"),
        UsuarioId = r.GetInt32("usuario_id"),
        Nombre = r.GetString("nombre"),
        FechaInicio = r.GetDateTime("fecha_inicio"),
        FechaFin = r.GetDateTime("fecha_fin"),
        SaldoInicial = r.GetDecimal("saldo_inicial"),
        Estado = (EstadoPeriodo)Enum.Parse(typeof(EstadoPeriodo), r.GetString("estado")),
        Reabierto = r.GetBoolean("reabierto")
    };
}
