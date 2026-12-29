# Add a language

1. Copy `en.json` and name the copy after the language's code, such as `de.json` for German or `fi.json` for Finnish.
2. Write the language's own name in `languageName`, such as `Deutsch`. That is what people see in the menu.
3. Translate the text to the right of each colon. Leave the words on the left, and words in braces such as `{name}`, as they are.
4. Restart the server. The language is now in the menu.

Texts you leave out are shown in English, so a half-finished translation works too. `npm test` finds misspelled entries and missing `{name}` words.

`foods` decides which shop section an item lands in. Put the words people in your country write on their lists there, separated by commas. Give plurals too, unless they only add an "s". The end of a word is enough, so "bread" also finds "flatbread". A family can use words from every language at once.

`portions`, `pieces`, `portionsEach`, `left`, `pricesMissing`, `showFound`, `itemsAdded` and `itemsRemoved` can have the plural forms your language needs: `zero`, `one`, `two`, `few`, `many` and `other`. Only `other` is required.

`units` is the menu for how much you bought. Use words the app recognises (see below), and one that only means "pieces".

To have kitchen measures in your language recognised in ingredients, add them to `../js/ingredients.js`: weights and volumes to `MEASURES`, and things that are counted, such as cans, to `UNITS`. Names of common food go in `../js/foods.js`, so a price per kilo also works for "2 dl flour" or "1 onion". Cooking mode uses `ENDING`, `JOINS`, `AFTER_NAME` and `TIME` in the same file to find ingredients and times in the steps.
