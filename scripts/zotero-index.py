import json
import re
import sqlite3
import sys
from pathlib import Path

try:
    database = Path(sys.argv[1]).resolve()
    connection = sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=0.3)
    connection.execute('PRAGMA query_only=ON')
    connection.execute('BEGIN')
    libraries = {row[0]: 'users/0' for row in connection.execute("SELECT libraryID FROM libraries WHERE type='user'")}
    names = [{'id': 'users/0', 'name': 'My library'}]
    for library_id, group_id, name in connection.execute('SELECT libraryID,groupID,name FROM groups'):
        libraries[library_id] = 'groups/' + str(group_id)
        names.append({'id': libraries[library_id], 'name': name})
    fields = {}
    for item_id, field, value in connection.execute('SELECT d.itemID,f.fieldName,v.value FROM itemData d JOIN fields f ON f.fieldID=d.fieldID JOIN itemDataValues v ON v.valueID=d.valueID'):
        fields.setdefault(item_id, {})[field] = value
    creators = {}
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    creator_columns = {row[1] for row in connection.execute('PRAGMA table_info(creators)')}
    first_name = 'c.firstName' if 'firstName' in creator_columns else "''"
    field_mode = 'c.fieldMode' if 'fieldMode' in creator_columns else '0'
    author_filter = "WHERE ic.creatorTypeID=(SELECT creatorTypeID FROM creatorTypes WHERE creatorType='author')" if 'creatorTypes' in tables else ''
    for item_id, first, last, mode in connection.execute(f'SELECT ic.itemID,{first_name},c.lastName,{field_mode} FROM itemCreators ic JOIN creators c ON c.creatorID=ic.creatorID {author_filter} ORDER BY ic.orderIndex'):
        creators.setdefault(item_id, []).append({'given': first or '', 'family': last or '', 'literal': last if mode else ''})
    item_types = dict(connection.execute('SELECT i.itemID,t.typeName FROM items i JOIN itemTypes t ON i.itemTypeID=t.itemTypeID')) if 'itemTypes' in tables else {}
    attachments = []
    for item_id, key, library_id, parent_id, parent_key, filename in connection.execute("SELECT i.itemID,i.key,i.libraryID,a.parentItemID,p.key,a.path FROM items i JOIN itemAttachments a ON a.itemID=i.itemID LEFT JOIN items p ON p.itemID=a.parentItemID WHERE (a.contentType='application/pdf' OR lower(a.path) LIKE '%.pdf') AND i.itemID NOT IN (SELECT itemID FROM deletedItems) AND (a.parentItemID IS NULL OR a.parentItemID NOT IN (SELECT itemID FROM deletedItems))"):
        meta = fields.get(parent_id or item_id, {})
        authors = creators.get(parent_id or item_id, [])
        publication_date = meta.get('date', '')
        year = re.search(r'\b(?:19|20)\d{2}\b', publication_date)
        bibliography = {
            'title': meta.get('title', ''), 'authors': authors, 'year': year.group(0) if year else '',
            'publicationDate': publication_date,
            'type': {'journalArticle': 'article', 'conferencePaper': 'inproceedings', 'book': 'book', 'thesis': 'phdthesis'}.get(item_types.get(parent_id or item_id), 'misc'),
            'journal': meta.get('publicationTitle', ''), 'booktitle': meta.get('proceedingsTitle', meta.get('conferenceName', '')),
            'volume': meta.get('volume', ''), 'number': meta.get('issue', ''), 'pages': meta.get('pages', ''),
            'publisher': meta.get('publisher', ''), 'doi': meta.get('DOI', ''), 'url': meta.get('url', '')
        }
        attachments.append({'key': key, 'parentKey': parent_key or key, 'library': libraries.get(library_id, 'users/0'), 'path': filename, 'title': meta.get('title'), 'year': meta.get('date', ''), 'authors': ', '.join(a['family'] for a in authors), 'bibliography': bibliography})
    annotations = None
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if 'itemAnnotations' in tables:
        annotations = []
        types = {1: 'highlight', 2: 'note', 3: 'image', 4: 'ink', 5: 'underline', 6: 'text'}
        columns = {row[1] for row in connection.execute('PRAGMA table_info(items)')}
        dates = ',i.dateAdded,i.dateModified,i.version' if {'dateAdded', 'dateModified', 'version'} <= columns else ',NULL,NULL,NULL'
        query = 'SELECT i.key,i.libraryID,p.key,a.type,a.authorName,a.text,a.comment,a.color,a.pageLabel,a.sortIndex,a.position' + dates + ' FROM itemAnnotations a JOIN items i ON i.itemID=a.itemID JOIN items p ON p.itemID=a.parentItemID WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems) ORDER BY a.sortIndex'
        for key, library_id, parent, kind, author, text, comment, color, label, sort_index, position, added, modified, version in connection.execute(query):
            annotations.append({'key': key, 'library': libraries.get(library_id, 'users/0'), 'itemType': 'annotation', 'parentItem': parent, 'annotationType': types.get(kind, str(kind)), 'annotationAuthorName': author or '', 'annotationText': text or '', 'annotationComment': comment or '', 'annotationColor': color, 'annotationPageLabel': label, 'annotationSortIndex': sort_index, 'annotationPosition': position, 'dateAdded': added, 'dateModified': modified, 'version': version})
    connection.rollback()
    connection.close()
    print(json.dumps({'libraries': names, 'attachments': attachments, 'annotations': annotations}))
except (sqlite3.Error, OSError, IndexError) as error:
    print(json.dumps({'unavailable': str(error)}))
