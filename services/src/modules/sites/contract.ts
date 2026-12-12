// Что служба сайтов отдаёт соседям: запись сайта по имени и по адресу запроса, страницу документа на адресе проекта — поставить и убрать,
// адрес сайту из git — дать и снять, сайт записей убранного проекта — снять.
export { dropDocsSite, dropGitSite, dropPage, gitSite, placePage, published, siteAt, type Site } from "./sites.ts";
