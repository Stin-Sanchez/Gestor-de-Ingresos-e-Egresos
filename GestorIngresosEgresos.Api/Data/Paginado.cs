using GestorIngresosEgresos.Api.Modelo;
using MySql.Data.MySqlClient;

namespace GestorIngresosEgresos.Api.Data;

// Un solo sitio que sabe paginar: cuenta, ajusta la pagina y trae solo esas filas.
// Cada repositorio le pasa su SELECT (con ORDER BY), sus parametros y su mapeo.
public static class Paginado
{
    public static Pagina<T> Paginar<T>(this Db db, string sql, Action<MySqlParameterCollection> parametros,
        Func<MySqlDataReader, T> mapear, PedidoPagina pedido)
    {
        using var conn = db.Open();

        int total;
        using (var contar = new MySqlCommand($"SELECT COUNT(*) FROM ({sql}) t", conn))
        {
            parametros(contar.Parameters);
            total = Convert.ToInt32(contar.ExecuteScalar());
        }

        int numero = Pagina<T>.Ajustar(pedido.Numero, pedido.Tamano, total);
        using var cmd = new MySqlCommand($"{sql} LIMIT @lim OFFSET @off", conn);
        parametros(cmd.Parameters);
        cmd.Parameters.AddWithValue("@lim", pedido.Tamano);
        cmd.Parameters.AddWithValue("@off", (numero - 1) * pedido.Tamano);

        var items = new List<T>();
        using var r = cmd.ExecuteReader();
        while (r.Read()) items.Add(mapear(r));
        return new Pagina<T>(items, total, numero, pedido.Tamano);
    }
}
