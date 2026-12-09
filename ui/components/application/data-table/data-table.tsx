"use client";

import {
  flexRender, getCoreRowModel, useReactTable, type ColumnDef,
} from "@tanstack/react-table";

import {
  Table, TableBody, TableCell, TableColumn, TableHeader, TableRow,
} from "@/components/base/table/table";

// Adapted from the BoardUI data table. Pagination is controlled by the recording API.
export function DataTable<T>({ data, columns, label, rowId }: {
  data: T[];
  columns: ColumnDef<T>[];
  label: string;
  rowId: (row: T) => string;
}) {
  // TanStack supplies its own stable table instance and the caller owns pagination.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({ data, columns, getRowId: rowId, getCoreRowModel: getCoreRowModel() });
  return (
    <Table aria-label={label} size="sm" className="min-w-[780px]">
      <TableHeader>
        {table.getFlatHeaders().map((header, index) => (
          <TableColumn key={header.id} id={header.id} isRowHeader={index === 0}>
            {flexRender(header.column.columnDef.header, header.getContext())}
          </TableColumn>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id} id={row.id}>
            {row.getVisibleCells().map((cell) => (
              <TableCell key={cell.id} id={cell.id}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
