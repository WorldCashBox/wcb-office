"use client";
import { useBoard } from "./BoardProvider";
export function TableView() {
  const { board, matchesFilters, selectCard } = useBoard();
  const rows = board.columns.flatMap(column => column.cards.filter(matchesFilters).map(card => ({ card, status: column.title })));
  return <div style={{ overflowX: "auto" }}><table className="table"><caption>Задачи</caption><thead><tr>
    <th scope="col">Задача</th><th scope="col">Статус</th><th scope="col">Исполнитель</th><th scope="col">Срок</th>
  </tr></thead><tbody>{rows.map(({ card, status }) => <tr key={card.id}>
    <td><button className="btn btn-ghost" onClick={() => selectCard(card.id)}>{card.title}</button></td>
    <td>{status}</td><td>{card.assignees.map(a => a.name).join(", ") || "Не назначен"}</td><td>{card.dueDate || "Без срока"}</td>
  </tr>)}</tbody></table>{!rows.length && <p className="empty-hint">Нет задач по выбранным фильтрам.</p>}</div>;
}
