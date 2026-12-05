using GestorIngresosEgresos.Api.Modelo;
using GestorIngresosEgresos.Api.Repository;
using MySql.Data.MySqlClient;

namespace GestorIngresosEgresos.Api.Services;

public class CategoriaService(CategoriaRepository repo)
{
    // Lo que recibe una cuenta nueva. migration_v10.sql agrega las cuatro ultimas a las existentes.
    public static readonly string[] PorDefecto =
    [
        "Alimentacion", "Transporte", "Salud", "Educacion", "Entretenimiento", "Servicios basicos",
        "Ropa", "Deuda / Abono", "Otro", "Recargas", "Hogar", "Caprichos", "Trabajo"
    ];

    public List<CategoriaGasto> ObtenerTodas(int usuarioId) => repo.ObtenerTodas(usuarioId);

    public Pagina<CategoriaGasto> ObtenerPagina(int usuarioId, PedidoPagina pedido) => repo.ObtenerPagina(usuarioId, pedido);
    public void SembrarPorDefecto(int usuarioId) => repo.Sembrar(usuarioId, PorDefecto);

    // Todo lo que guarda un categoria_id que vino del cliente pasa por aqui: sin esto se
    // podria colgar un gasto de la categoria de otro usuario y ver su nombre.
    public void ExigirPropia(int usuarioId, int? categoriaId)
    {
        if (categoriaId is int id && !repo.Pertenece(usuarioId, id))
            throw new ArgumentException("Esa categoría no existe.");
    }

    public CategoriaGasto Crear(int usuarioId, string? nombre)
    {
        var limpio = Validar(nombre);
        return Duplicado(() => repo.Crear(usuarioId, limpio), limpio);
    }

    public void Renombrar(int usuarioId, int id, string? nombre)
    {
        var limpio = Validar(nombre);
        if (!Duplicado(() => repo.Renombrar(usuarioId, id, limpio), limpio))
            throw new KeyNotFoundException("Categoría no encontrada.");
    }

    // Con gastos, hay que decir a donde van (null = sin categoria); sin gastos se borra y ya.
    public void Eliminar(int usuarioId, int id, int? moverA)
    {
        if (!repo.Pertenece(usuarioId, id)) throw new KeyNotFoundException("Categoría no encontrada.");
        if (moverA == id) throw new ArgumentException("No puedes mover los gastos a la misma categoría que borras.");
        ExigirPropia(usuarioId, moverA);
        repo.Eliminar(usuarioId, id, moverA);
    }

    public int ContarGastos(int usuarioId, int id) => repo.ContarGastos(usuarioId, id);

    private static string Validar(string? nombre)
    {
        var limpio = (nombre ?? "").Trim();
        if (limpio.Length is 0 or > 50)
            throw new ArgumentException("El nombre debe tener entre 1 y 50 caracteres.");
        return limpio;
    }

    private static T Duplicado<T>(Func<T> accion, string nombre)
    {
        try { return accion(); }
        catch (MySqlException ex) when (ex.Number == CategoriaRepository.ErrorDuplicado)
        {
            throw new InvalidOperationException($"Ya tienes una categoría llamada \"{nombre}\".");
        }
    }
}
