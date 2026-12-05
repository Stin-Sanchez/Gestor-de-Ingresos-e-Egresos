using GestorIngresosEgresos.Api.Data;
using GestorIngresosEgresos.Api.Modelo;
using MySql.Data.MySqlClient;

namespace GestorIngresosEgresos.Api.Repository;

// Cada usuario tiene su propio catalogo (schema v10).
public class CategoriaRepository(Db db)
{
    // MySQL: violacion de UNIQUE (usuario_id, nombre).
    public const int ErrorDuplicado = 1062;

    public List<CategoriaGasto> ObtenerTodas(int usuarioId)
    {
        var lista = new List<CategoriaGasto>();
        using var conn = db.Open();
        using var cmd = new MySqlCommand("SELECT id, nombre FROM categorias_gasto WHERE usuario_id = @uid ORDER BY nombre", conn);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        using var r = cmd.ExecuteReader();
        while (r.Read())
            lista.Add(new CategoriaGasto { Id = r.GetInt32("id"), Nombre = r.GetString("nombre") });
        return lista;
    }

    public Pagina<CategoriaGasto> ObtenerPagina(int usuarioId, PedidoPagina pedido) =>
        db.Paginar("SELECT id, nombre FROM categorias_gasto WHERE usuario_id = @uid ORDER BY nombre",
            ps => ps.AddWithValue("@uid", usuarioId),
            r => new CategoriaGasto { Id = r.GetInt32("id"), Nombre = r.GetString("nombre") },
            pedido);

    public bool Pertenece(int usuarioId, int id)
    {
        using var conn = db.Open();
        using var cmd = new MySqlCommand("SELECT 1 FROM categorias_gasto WHERE id = @id AND usuario_id = @uid", conn);
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        return cmd.ExecuteScalar() is not null;
    }

    public CategoriaGasto Crear(int usuarioId, string nombre)
    {
        using var conn = db.Open();
        using var cmd = new MySqlCommand(@"INSERT INTO categorias_gasto (nombre, usuario_id) VALUES (@n, @uid);
                                           SELECT LAST_INSERT_ID();", conn);
        cmd.Parameters.AddWithValue("@n", nombre);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        return new CategoriaGasto { Id = Convert.ToInt32(cmd.ExecuteScalar()), Nombre = nombre };
    }

    // Para cuentas nuevas: INSERT IGNORE por si el nombre ya existiera.
    public void Sembrar(int usuarioId, IEnumerable<string> nombres)
    {
        using var conn = db.Open();
        foreach (var n in nombres)
        {
            using var cmd = new MySqlCommand("INSERT IGNORE INTO categorias_gasto (nombre, usuario_id) VALUES (@n, @uid)", conn);
            cmd.Parameters.AddWithValue("@n", n);
            cmd.Parameters.AddWithValue("@uid", usuarioId);
            cmd.ExecuteNonQuery();
        }
    }

    public bool Renombrar(int usuarioId, int id, string nombre)
    {
        using var conn = db.Open();
        using var cmd = new MySqlCommand("UPDATE categorias_gasto SET nombre = @n WHERE id = @id AND usuario_id = @uid", conn);
        cmd.Parameters.AddWithValue("@n", nombre);
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        return cmd.ExecuteNonQuery() > 0;
    }

    public int ContarGastos(int usuarioId, int id)
    {
        using var conn = db.Open();
        using var cmd = new MySqlCommand(@"SELECT COUNT(*) FROM gastos g JOIN periodos p ON p.id = g.periodo_id
                                           WHERE g.categoria_id = @id AND p.usuario_id = @uid", conn);
        cmd.Parameters.AddWithValue("@id", id);
        cmd.Parameters.AddWithValue("@uid", usuarioId);
        return Convert.ToInt32(cmd.ExecuteScalar());
    }

    // Mueve los gastos a otra categoria (o a ninguna) y borra, todo o nada: a medias
    // quedarian gastos apuntando a una categoria que ya no existe.
    public void Eliminar(int usuarioId, int id, int? moverA)
    {
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();

        using (var mover = new MySqlCommand(@"UPDATE gastos g JOIN periodos p ON p.id = g.periodo_id
                                              SET g.categoria_id = @destino
                                              WHERE g.categoria_id = @id AND p.usuario_id = @uid", conn, tx))
        {
            mover.Parameters.AddWithValue("@destino", (object?)moverA ?? DBNull.Value);
            mover.Parameters.AddWithValue("@id", id);
            mover.Parameters.AddWithValue("@uid", usuarioId);
            mover.ExecuteNonQuery();
        }
        using (var borrar = new MySqlCommand("DELETE FROM categorias_gasto WHERE id = @id AND usuario_id = @uid", conn, tx))
        {
            borrar.Parameters.AddWithValue("@id", id);
            borrar.Parameters.AddWithValue("@uid", usuarioId);
            borrar.ExecuteNonQuery();
        }
        tx.Commit();
    }
}
