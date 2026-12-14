// The name shown on courts and lists. Tracking data gives "first last"; the
// last word is right for most players, but Spanish double surnames would show
// the second one (Andres Feliz Sarita as "Sarita"), and a few records split the
// name oddly. These are the players a coach knows by another word.
const SHOWN_SURNAMES: Record<string, string> = {
  "Archange Izaw Bolavie": "Izaw-Bolavie",
  "Joel Parra Lopez": "Parra",
  "Jose Francisco Ortega Soriano": "Ortega",
  "Guillem Ferrando Porro": "Ferrando",
  "Otis Livingston II": "Livingston",
  "Sergi Martinez Costa": "Martinez",
  "Rafael Villar Cornago": "Villar",
  "De La Torre Ruben Lopez": "Lopez de la Torre",
  "Jaime Fernandez Manzanares": "Fernandez",
  "Joaquin Nazar Rodriguez Olivera": "Rodriguez",
  "Miguel Allen Montesdeoca": "Allen",
  "Loucas Nzambi Maniema": "Nzambi",
  "Ivan Cruz Uceda": "Cruz",
  "Hector Alderete Diaz": "Alderete",
  "Jaime Fernandez Bernabe": "Fernandez",
  "Andres Feliz Sarita": "Feliz",
  "Usman Garuba Alari": "Garuba",
  "Jhivvan Jameel Jackson Melendez": "Jackson",
  "Pablo Almazan Sierra": "Almazan",
};

export const surname = (name: string) => {
  const clean = name.trim().replace(/\s+/g, " ");
  return SHOWN_SURNAMES[clean] ?? clean.split(" ").at(-1) ?? name;
};
